package ledger;

import java.util.*;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.*;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.http.HttpStatus;
import jakarta.servlet.http.HttpServletRequest;
import static ledger.Book.*;

@RestController
@Profile("!worker & !migrate")
@RequestMapping("/api/v1/recovery")
@PreAuthorize("hasRole('CONTROLLER')")
class Recovery {
    private final JdbcTemplate db;
    private final Api api;
    private final Book book;
    Recovery(JdbcTemplate db,Api api,Book book) {
        this.db=db;
        this.api=api;
        this.book=book;
    }

    @GetMapping
    List<Map<String,Object>> list(HttpServletRequest r) {
        return db.queryForList("""
            select o.id,o.aggregate,o.version,o.dead,d.failure from outbox_events o
            left join dead_letters d on d.body=o.body::text and d.replayed is null
            where o.tenant=? and (o.dead or d.failure is not null) order by o.version limit 40""",api.actor(r).tenant());
    }

    @PostMapping("/{id}")
    @Transactional
    void retry(HttpServletRequest r,@PathVariable UUID id) {
        var actor=api.actor(r);
        int count=db.update("""
            update outbox_events o set dead=false,published=null,due=now(),attempts=0
            where tenant=? and id=? and (dead or exists(select 1 from dead_letters d
                where d.body=o.body::text and d.replayed is null))""",actor.tenant(),id);
        require(count==1,HttpStatus.CONFLICT,"No failed delivery");
        db.update("""
            update dead_letters set replayed=now() where body=(select body::text from outbox_events where tenant=? and id=?)
            and replayed is null""",actor.tenant(),id);
        book.audit(actor,id,"REPLAY","Retry original outbox event");
        Fault.hit("replay",id);
    }
}
