package ledger;

import java.util.*;
import java.util.function.Supplier;
import java.nio.charset.StandardCharsets;
import java.security.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.http.HttpStatus;
import tools.jackson.databind.ObjectMapper;
import static org.springframework.http.HttpStatus.*;

@Service
@org.springframework.context.annotation.Profile("!worker & !migrate")
@Transactional
public class Book {
    static final long MAX = 1_000_000_000_000L;
    static final Set<String> CURRENCIES = Set.of("USD","EUR","INR");
    enum Scenario { SUCCESS,DUPLICATE,MISSING,MISMATCH,OUT_OF_ORDER,LOST,TIMEOUT,TEMPORARY,REFUSED }
    record Actor(UUID tenant, String login, UUID trace) {}
    record Opening(String name, String currency, long amount) {}
    record Transfer(UUID source, UUID destination, long amount, Scenario scenario) {}
    record Result(UUID id, String state, long version, UUID correlation) {}
    record Payment(UUID id, UUID source, UUID destination, long amount, String currency,
                   String state, long version, Scenario scenario) {}
    record Payload(long amount, String currency, Scenario scenario, String state) {}
    record Event(UUID eventId, String eventType, int schemaVersion, UUID tenantId, UUID aggregateId,
                 long aggregateVersion, String occurredAt, UUID correlationId, Payload payload) {}
    record Receipt(UUID tenant, UUID payment, UUID receipt, long amount, String currency, String status) {}

    final JdbcTemplate db;
    final ObjectMapper json;

    Book(JdbcTemplate db, ObjectMapper json) {
        this.db = db;
        this.json = json;
    }

    static void require(boolean condition, HttpStatus code, String reason) {
        if (!condition) throw new ResponseStatusException(code,reason);
    }

    static String hash(String input) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                .digest(input.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException(ex);
        }
    }

    private Result once(Actor actor, String operation, String key, Object input, Supplier<Result> work) {
        require(key!=null && key.matches("[a-zA-Z0-9_-]{8,100}"),BAD_REQUEST,"Invalid idempotency key");
        String digest = hash(json.writeValueAsString(List.of(actor.login(),input)));
        UUID t = actor.tenant();
        int inserted = db.update("""
            insert into idempotency_records(tenant,operation,request_key,digest) values(?,?,?,?)
            on conflict do nothing""",t,operation,key,digest);
        if (inserted==0) {
            var row = db.queryForMap("""
                select digest,response::text as response from idempotency_records
                where tenant=? and operation=? and request_key=?""",t,operation,key);
            require(digest.equals(row.get("digest")),CONFLICT,"Key already used with different input");
            return json.readValue((String)row.get("response"),Result.class);
        }
        Result result = work.get();
        db.update("""
            update idempotency_records set response=?::jsonb where tenant=? and operation=? and request_key=?""",
            json.writeValueAsString(result),t,operation,key);
        if(operation.equals("reserve")) Fault.hit("before-commit",result.id());
        return result;
    }

    void audit(Actor a, UUID subject, String action, String reason) {
        db.update("""
            insert into audit_records(tenant,actor,subject,action,reason,correlation) values(?,?,?,?,?,?)""",
            a.tenant(),a.login(),subject,action,reason,a.trace());
    }

    private UUID system(UUID tenant, String currency, String kind) {
        return db.queryForObject("select id from accounts where tenant=? and currency=? and kind=?",
            UUID.class,tenant,currency,kind);
    }

    private void post(Actor a, UUID payment, String action, UUID debit, UUID credit, long amount, String currency) {
        db.queryForObject("select post(?,?,?,?,?,?,?,?)",Long.class,
            a.tenant(),payment,action,debit,credit,amount,currency,a.trace());
    }

    public Result open(Actor a, String key, Opening request) {
        require(request.name()!=null && !request.name().isBlank() && request.name().length()<=80
            && request.currency()!=null && CURRENCIES.contains(request.currency())
            && request.amount()>=0 && request.amount()<=MAX,UNPROCESSABLE_CONTENT,"Invalid account");
        return once(a,"open",key,request,()->{
            UUID id = UUID.randomUUID();
            db.update("insert into accounts(tenant,id,name,kind,currency) values(?,?,?,'CUSTOMER',?)",
                a.tenant(),id,request.name().strip(),request.currency());
            if (request.amount()>0) {
                post(a,null,"FUND",system(a.tenant(),request.currency(),"FUNDING"),id,request.amount(),request.currency());
            }
            audit(a,id,"OPEN","Simulated opening balance");
            return new Result(id,"OPEN",1,a.trace());
        });
    }

    public Result reserve(Actor a, String key, Transfer transfer) {
        require(transfer.amount()>0 && transfer.amount()<=MAX && transfer.source()!=null
            && transfer.destination()!=null && !transfer.source().equals(transfer.destination())
            && transfer.scenario()!=null,UNPROCESSABLE_CONTENT,"Invalid transfer");
        return once(a,"reserve",key,transfer,()->{
            var currencies = db.queryForList("""
                select currency from accounts where tenant=? and id in (?,?) and kind='CUSTOMER' and status='OPEN'""",
                String.class,a.tenant(),transfer.source(),transfer.destination());
            require(currencies.size()==2,NOT_FOUND,"Open account unavailable");
            require(currencies.getFirst().equals(currencies.getLast()),UNPROCESSABLE_CONTENT,"Currency mismatch");
            UUID id = UUID.randomUUID();
            String currency = currencies.getFirst();
            db.update("""
                insert into payment_intents(tenant,id,source,destination,amount,currency,state,version,scenario)
                values(?,?,?,?,?,?,'INITIATED',1,?)""",a.tenant(),id,transfer.source(),transfer.destination(),
                transfer.amount(),currency,transfer.scenario().name());
            Payment payment = lock(a.tenant(),id);
            emit(a,payment,"INITIATED",1,"Transfer submitted");
            post(a,id,"RESERVE",transfer.source(),system(a.tenant(),currency,"RESERVED"),transfer.amount(),currency);
            return advance(a,payment,"RESERVED","Funds held");
        });
    }

    private Payment lock(UUID tenant, UUID id) {
        var rows = db.query("select * from payment_intents where tenant=? and id=? for update",
            (r,i)->new Payment(id,r.getObject("source",UUID.class),r.getObject("destination",UUID.class),
                r.getLong("amount"),r.getString("currency"),r.getString("state"),r.getLong("version"),
                Scenario.valueOf(r.getString("scenario"))),tenant,id);
        require(!rows.isEmpty(),NOT_FOUND,"Payment unavailable");
        return rows.getFirst();
    }

    private Result advance(Actor a, Payment p, String state, String reason) {
        long next = p.version()+1;
        require(db.update("""
            update payment_intents set state=?,version=? where tenant=? and id=? and version=?""",
            state,next,a.tenant(),p.id(),p.version())==1,CONFLICT,"Stale payment");
        return emit(a,p,state,next,reason);
    }

    private Result emit(Actor a, Payment p, String state, long version, String reason) {
        Event event = new Event(UUID.randomUUID(),"payment."+state,1,a.tenant(),p.id(),version,
            java.time.Instant.now().toString(),a.trace(),new Payload(p.amount(),p.currency(),p.scenario(),state));
        db.update("insert into outbox_events(id,tenant,aggregate,version,body) values(?,?,?,?,?::jsonb)",
            event.eventId(),a.tenant(),p.id(),version,json.writeValueAsString(event));
        audit(a,p.id(),state,reason);
        return new Result(p.id(),state,version,a.trace());
    }

    public Result capture(Actor a, String key, UUID id) {
        return once(a,"capture",key,id,()->{
            Payment p = lock(a.tenant(),id);
            require(p.state().equals("RESERVED"),CONFLICT,"Only reservations can be captured");
            post(a,id,"CAPTURE",system(a.tenant(),p.currency(),"RESERVED"),
                system(a.tenant(),p.currency(),"CLEARING"),p.amount(),p.currency());
            advance(a,p,"CAPTURED","Funds moved to clearing");
            return advance(a,lock(a.tenant(),id),"PENDING","Awaiting signed settlement receipt");
        });
    }

    public Result reverse(Actor a, String key, UUID id, String reason) {
        require(reason!=null && !reason.isBlank() && reason.length()<=200,BAD_REQUEST,"Reason required");
        return once(a,"reverse",key,List.of(id,reason),()->{
            Payment p = lock(a.tenant(),id);
            require(p.state().equals("SETTLED"),CONFLICT,"Only settled payments can be reversed");
            post(a,id,"REVERSE",p.destination(),p.source(),p.amount(),p.currency());
            return advance(a,p,"REVERSED",reason);
        });
    }

    public Result receive(Actor a, UUID nonce, Receipt r) {
        require(r.tenant()!=null && r.tenant().equals(a.tenant()) && r.payment()!=null && r.receipt()!=null
            && r.amount()>0 && r.amount()<=MAX && r.currency()!=null && CURRENCIES.contains(r.currency())
            && r.status()!=null && Set.of("ACCEPTED","REFUSED","PENDING").contains(r.status()),
            BAD_REQUEST,"Invalid receipt");
        require(db.update("insert into webhook_nonces(nonce) values(?) on conflict do nothing",nonce)==1,
            CONFLICT,"Replayed delivery");
        return once(a,"receipt",r.receipt().toString(),r,()->{
            Payment p = lock(a.tenant(),r.payment());
            db.update("insert into receipts(tenant,payment,receipt,status,amount,currency) values(?,?,?,?,?,?)",
                a.tenant(),p.id(),r.receipt(),r.status(),r.amount(),r.currency());
            if (!p.state().equals("PENDING") || r.amount()!=p.amount() || !r.currency().equals(p.currency())
                    || r.status().equals("PENDING")) {
                audit(a,p.id(),"REVIEW","Receipt held for reconciliation");
                return new Result(p.id(),p.state(),p.version(),a.trace());
            }
            boolean accepted = r.status().equals("ACCEPTED");
            post(a,p.id(),accepted?"SETTLE":"REFUND",system(a.tenant(),p.currency(),"CLEARING"),
                accepted?p.destination():p.source(),p.amount(),p.currency());
            return advance(a,p,accepted?"SETTLED":"FAILED",accepted?"Partner accepted":"Partner refused, funds returned");
        });
    }
}
