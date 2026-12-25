package ledger;

import java.util.*;
import org.springframework.context.annotation.Profile;
import org.springframework.data.domain.PageRequest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.dao.DataAccessException;
import org.springframework.http.*;
import jakarta.servlet.http.HttpServletRequest;
import static org.springframework.http.HttpStatus.*;
import static ledger.Book.*;

@RestController
@Profile("!worker & !migrate")
@RequestMapping("/api/v1")
class Api {
    private final Book book;
    private final JdbcTemplate db;
    private final Accounts accounts;

    Api(Book book, Accounts accounts, JdbcTemplate db) {
        this.book=book;
        this.db=db;
        this.accounts=accounts;
    }

    Actor actor(HttpServletRequest request) {
        String login=request.getUserPrincipal().getName();
        UUID tenant=db.queryForObject("""
            select tenant from memberships m join users u on u.id=m.actor where u.login=?""",UUID.class,login);
        return new Actor(tenant,login,(UUID)request.getAttribute("trace"));
    }

    @GetMapping("/session")
    Map<String,Object> session(HttpServletRequest r) {
        if(r.getUserPrincipal()==null) return Map.of("authenticated",false);
        var a=actor(r);
        return Map.of("authenticated",true,"tenant",a.tenant(),"login",a.login(),"controller",r.isUserInRole("CONTROLLER"),
            "write",!r.isUserInRole("AUDITOR"));
    }

    @GetMapping("/accounts")
    List<Account.View> accounts(HttpServletRequest r, @RequestParam(defaultValue="0") int page) {
        require(page>=0 && page<=10000,BAD_REQUEST,"Invalid page");
        return accounts.findByTenantOrderByName(actor(r).tenant(),PageRequest.of(page,100))
            .stream().map(Account::view).toList();
    }

    @GetMapping("/accounts/{id}")
    Account.View account(HttpServletRequest r,@PathVariable UUID id) {
        return accounts.findByTenantAndId(actor(r).tenant(),id).orElseThrow(()->new ResponseStatusException(NOT_FOUND)).view();
    }

    @PostMapping("/accounts")
    @PreAuthorize("hasRole('CONTROLLER')")
    Result open(HttpServletRequest r,@RequestHeader("Idempotency-Key") String key,@RequestBody Opening body) {
        return book.open(actor(r),key,body);
    }

    @PostMapping("/payments")
    @PreAuthorize("hasAnyRole('OPERATOR','CONTROLLER')")
    Result reserve(HttpServletRequest r,@RequestHeader("Idempotency-Key") String key,@RequestBody Transfer body) {
        Result result=book.reserve(actor(r),key,body);
        Fault.hit("after-commit",result.id());
        return result;
    }

    @PostMapping("/payments/{id}/capture")
    @PreAuthorize("hasAnyRole('OPERATOR','CONTROLLER')")
    Result capture(HttpServletRequest r,@RequestHeader("Idempotency-Key") String key,@PathVariable UUID id) {
        return book.capture(actor(r),key,id);
    }

    record Reason(String reason) {}
    @PostMapping("/payments/{id}/reverse")
    @PreAuthorize("hasRole('CONTROLLER')")
    Result reverse(HttpServletRequest r,@RequestHeader("Idempotency-Key") String key,@PathVariable UUID id,
                   @RequestBody Reason body) {
        return book.reverse(actor(r),key,id,body.reason());
    }

    @GetMapping("/payments/{id}")
    Map<String,Object> payment(HttpServletRequest r,@PathVariable UUID id) {
        UUID t=actor(r).tenant();
        var payment=db.queryForList("""
            select p.*,s.name as sender,d.name as recipient from payment_intents p
            join accounts s on s.tenant=p.tenant and s.id=p.source
            join accounts d on d.tenant=p.tenant and d.id=p.destination
            where p.tenant=? and p.id=?""",t,id);
        require(!payment.isEmpty(),NOT_FOUND,"Payment unavailable");
        return Map.of("payment",payment.getFirst(),"journal",journal(t,id,null,Long.MAX_VALUE),
            "history",db.queryForList("select * from audit_records where tenant=? and subject=? order by id limit 50",t,id),
            "receipts",db.queryForList("select * from receipts where tenant=? and payment=? order by received limit 50",t,id));
    }

    @GetMapping("/payments")
    List<Map<String,Object>> payments(HttpServletRequest r,@RequestParam(defaultValue="") String state,
            @RequestParam(defaultValue="") String search,@RequestParam(defaultValue="") String before) {
        require(search.length()<=80,BAD_REQUEST,"Search too long");
        return db.queryForList("""
            select p.*,s.name as sender,d.name as recipient,p.created::text||'/'||p.id as cursor from payment_intents p
            join accounts s on s.tenant=p.tenant and s.id=p.source
            join accounts d on d.tenant=p.tenant and d.id=p.destination
            where p.tenant=? and (?='' or p.state=?) and (?='' or strpos(lower(s.name||' '||d.name||' '||p.id),lower(?))>0)
            and (p.created,p.id)<(coalesce(nullif(split_part(?,'/',1),'')::timestamptz,'infinity'),
                coalesce(nullif(split_part(?,'/',2),'')::uuid,'ffffffff-ffff-ffff-ffff-ffffffffffff'))
            order by p.created desc,p.id desc limit 40""",
            actor(r).tenant(),state,state,search,search,before,before);
    }

    @GetMapping("/journal")
    List<Map<String,Object>> journal(HttpServletRequest r,@RequestParam(required=false) UUID account,
                                     @RequestParam(defaultValue="9223372036854775807") long before) {
        if(account!=null) account(r,account);
        return journal(actor(r).tenant(),null,account,before);
    }

    @GetMapping("/accounts/{id}/statement")
    List<Map<String,Object>> statement(HttpServletRequest r,@PathVariable UUID id,
            @RequestParam(defaultValue="9223372036854775807") long before) {
        return journal(r,id,before);
    }

    private List<Map<String,Object>> journal(UUID t,UUID payment,UUID account,long before) {
        String filter=payment!=null?"and j.payment=?":account!=null?"and e.account=?":"";
        var args=new ArrayList<Object>(List.of(t,before));
        if(payment!=null || account!=null) args.add(payment!=null?payment:account);
        return db.queryForList("""
            select j.id,j.payment,j.action,j.occurred,j.correlation,e.side,e.amount,e.currency,
            e.balance_after::text as balance_after,a.name,e.account from journal_transactions j
            join journal_entries e on e.tenant=j.tenant and e.journal=j.id
            join accounts a on a.tenant=e.tenant and a.id=e.account
            where j.tenant=? and j.id<?"""+" "+filter+
            " order by j.id desc,e.side desc limit "+(account==null?80:40),args.toArray());
    }

    @GetMapping("/audit")
    @PreAuthorize("hasAnyRole('AUDITOR','CONTROLLER')")
    List<Map<String,Object>> audit(HttpServletRequest r,@RequestParam(defaultValue="9223372036854775807") long before) {
        return db.queryForList("select * from audit_records where tenant=? and id<? order by id desc limit 40",
            actor(r).tenant(),before);
    }

    @GetMapping("/health")
    Map<String,Object> health(HttpServletRequest r) {
        return db.queryForMap("""
            select count(*) filter(where published is null) as queued,
            count(*) filter(where dead) as dead,coalesce(sum(attempts),0) as retries,
            count(*) filter(where published is not null and i.id is null) as lag,
            (select count(*) from payment_intents where tenant=? and state='FAILED') as failed,
            (select count(*) from reconciliation_exceptions where tenant=?) as exceptions
            from outbox_events o left join worker_inbox i on i.id=o.id where o.tenant=?""",
            actor(r).tenant(),actor(r).tenant(),actor(r).tenant());
    }
}

@RestController
@Profile("!worker & !migrate")
class Csrf {
    @GetMapping("/csrf")
    CsrfToken token(CsrfToken token) { return token; }
}

@RestControllerAdvice
class Problems {
    @ExceptionHandler(ResponseStatusException.class)
    ResponseEntity<?> problem(ResponseStatusException ex) {
        return ResponseEntity.status(ex.getStatusCode()).body(Map.of("message",ex.getReason()==null?"Unavailable":ex.getReason()));
    }

    @ExceptionHandler(DataAccessException.class)
    ResponseEntity<?> database(DataAccessException ex) {
        String code=ex.getMostSpecificCause() instanceof java.sql.SQLException sql?sql.getSQLState():"";
        org.slf4j.LoggerFactory.getLogger(Problems.class).warn("SQL state {}",code);
        return switch (code==null?"":code) {
            case "P0001" -> ResponseEntity.unprocessableEntity().body(Map.of("message","Insufficient available funds"));
            case "22003","23514","P0002" -> ResponseEntity.unprocessableEntity().body(Map.of("message","Invalid posting"));
            case "23505" -> ResponseEntity.status(409).body(Map.of("message","Already exists"));
            case "22007","22008","22P02" -> ResponseEntity.badRequest().body(Map.of("message","Invalid cursor"));
            default -> ResponseEntity.status(503).body(Map.of("message","Database unavailable. Retry with the same key."));
        };
    }
}
