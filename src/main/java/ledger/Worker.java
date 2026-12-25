package ledger;

import java.util.*;
import java.net.URI;
import java.net.http.*;
import java.time.*;
import java.util.concurrent.ThreadLocalRandom;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.*;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.kafka.listener.DefaultErrorHandler;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.stereotype.Component;
import org.springframework.util.backoff.ExponentialBackOff;
import tools.jackson.databind.ObjectMapper;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import static ledger.Book.*;

@Component
@Profile("worker")
class Worker {
    private final JdbcTemplate db;
    private final TransactionTemplate tx;
    private final ObjectMapper json;
    private final HttpClient http=HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build();
    private final String workerKey;
    private final String partnerKey;
    private final URI url;

    Worker(JdbcTemplate db,TransactionTemplate tx,ObjectMapper json,@Value("${WORKER_KEY}") String workerKey,
           @Value("${PARTNER_KEY}") String partnerKey,@Value("${ledger.receipt-url:http://api:8080/internal/receipt}") URI url) {
        this.db=db;
        this.tx=tx;
        this.json=json;
        this.workerKey=workerKey;
        this.partnerKey=partnerKey;
        this.url=url;
    }

    @Bean DefaultErrorHandler failures() {
        var backoff=new ExponentialBackOff(500,2);
        backoff.setMaxAttempts(5);
        backoff.setMaxInterval(8000);
        return new DefaultErrorHandler((record,error)->db.update("""
            insert into dead_letters(partition_id,position_id,body,failure) values(?,?,?,?) on conflict do nothing""",
            record.partition(),record.offset(),record.value(),error.getClass().getSimpleName()),backoff);
    }

    @KafkaListener(topics=Relay.TOPIC,groupId="settlement-v1",concurrency="3")
    void consume(ConsumerRecord<String,String> record) throws Exception {
        Event e=json.readValue(record.value(),Event.class);
        validate(e,record.key());
        UUID tenant=e.tenantId(),id=e.aggregateId();
        if(!e.payload().state().equals("PENDING")) {
            int inserted=db.update("""
                insert into worker_inbox(id,tenant,aggregate,version)
                select ?,?,?,? where ?=1 or exists(select 1 from worker_inbox
                    where tenant=? and aggregate=? and version=?)
                on conflict(tenant,aggregate,version) do nothing""",
                e.eventId(),tenant,id,e.aggregateVersion(),e.aggregateVersion(),tenant,id,e.aggregateVersion()-1);
            if(inserted==1) {
                Fault.hit("inbox",record.partition()+":"+record.offset()+":"+e.eventId());
                return;
            }
        }
        var processed=db.queryForList("select id from worker_inbox where tenant=? and aggregate=? and version=?",
            UUID.class,tenant,id,e.aggregateVersion());
        if(!processed.isEmpty()) {
            if(!processed.getFirst().equals(e.eventId())) throw new IllegalArgumentException("Conflicting version");
            return;
        }
        long last=db.queryForObject("select coalesce(max(version),0) from worker_inbox where tenant=? and aggregate=?",
            Long.class,tenant,id);
        if(last+1!=e.aggregateVersion()) throw new IllegalStateException("Missing predecessor");
        settle(e);
        db.update("insert into worker_inbox(id,tenant,aggregate,version) values(?,?,?,?) on conflict(id) do nothing",
            e.eventId(),tenant,id,e.aggregateVersion());
    }

    static void validate(Event e,String key) {
        if(e==null || e.eventId()==null || e.tenantId()==null || e.aggregateId()==null || e.correlationId()==null
            || !e.aggregateId().toString().equals(key) || e.schemaVersion()!=1 || e.payload()==null
            || e.payload().scenario()==null || e.payload().amount()<1 || e.payload().amount()>MAX
            || e.payload().currency()==null || e.payload().state()==null || !CURRENCIES.contains(e.payload().currency()) || !("payment."+e.payload().state()).equals(e.eventType())
            || !Set.of("INITIATED","RESERVED","CAPTURED","PENDING","SETTLED","FAILED","REVERSED").contains(e.payload().state()))
            throw new IllegalArgumentException("Invalid event");
        Instant.parse(e.occurredAt());
        long expected=switch(e.payload().state()) {
            case "INITIATED" -> 1;
            case "RESERVED" -> 2;
            case "CAPTURED" -> 3;
            case "PENDING" -> 4;
            case "REVERSED" -> 6;
            default -> 5;
        };
        if(e.aggregateVersion()!=expected) throw new IllegalArgumentException("Invalid version");
    }

    private void settle(Event event) throws Exception {
        var p=event.payload();
        if(p.scenario()==Scenario.MISSING) return;
        UUID t=event.tenantId(), id=event.aggregateId();
        String status=switch(p.scenario()) {
            case REFUSED -> "REFUSED";
            case OUT_OF_ORDER -> "PENDING";
            default -> "ACCEPTED";
        };
        long units=p.amount()+(p.scenario()==Scenario.MISMATCH?(p.amount()==MAX?-1:1):0);
        var receipt=new Receipt(t,id,UUID.randomUUID(),units,p.currency(),status);
        var saved=tx.execute(s->{
            db.update("""
                insert into simulator_receipts(tenant,payment,receipt,body) values(?,?,?,?::jsonb)
                on conflict(tenant,payment) do update set attempt=simulator_receipts.attempt+1""",
                t,id,receipt.receipt(),json.writeValueAsString(receipt));
            return db.queryForMap("select body::text as body,attempt from simulator_receipts where tenant=? and payment=?",t,id);
        });
        Fault.hit("partner-persisted",id);
        Fault.checkDelivery();
        String body=(String)saved.get("body");
        if((int)saved.get("attempt")==1) {
            if(p.scenario()==Scenario.TEMPORARY || p.scenario()==Scenario.TIMEOUT) {
                Thread.sleep(ThreadLocalRandom.current().nextInt(50,200));
                throw new IllegalStateException("Simulated transient failure");
            }
            if(p.scenario()==Scenario.LOST) {
                deliver(body);
                throw new IllegalStateException("Simulated lost acknowledgement");
            }
        }
        deliver(body);
        if(p.scenario()==Scenario.DUPLICATE) deliver(body);
    }

    void deliver(String body) throws Exception {
        UUID nonce=UUID.randomUUID();
        long time=Instant.now().getEpochSecond();
        var request=HttpRequest.newBuilder(url).timeout(Duration.ofSeconds(5))
            .header("Content-Type","application/json").header("X-Worker",workerKey)
            .header("X-Time",Long.toString(time)).header("X-Nonce",nonce.toString())
            .header("X-Signature",Webhook.sign(partnerKey,time,nonce,body))
            .POST(HttpRequest.BodyPublishers.ofString(body)).build();
        var response=http.send(request,HttpResponse.BodyHandlers.ofString());
        if(response.statusCode()!=200 || !json.readValue(body,Receipt.class).payment().equals(
                json.readValue(response.body(),Result.class).id()))
            throw new IllegalStateException("Delivery rejected");
    }
}
