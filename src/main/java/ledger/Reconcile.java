package ledger;

import java.util.*;
import java.util.concurrent.atomic.AtomicBoolean;
import org.springframework.batch.core.job.*;
import org.springframework.batch.core.job.builder.JobBuilder;
import org.springframework.batch.core.job.parameters.JobParametersBuilder;
import org.springframework.batch.core.launch.JobOperator;
import org.springframework.batch.core.repository.JobRepository;
import org.springframework.batch.core.step.builder.StepBuilder;
import org.springframework.batch.infrastructure.item.*;
import org.springframework.context.annotation.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.bind.annotation.*;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.http.*;
import jakarta.servlet.http.HttpServletRequest;
import tools.jackson.databind.ObjectMapper;
import static ledger.Book.*;

@RestController
@Profile("!worker & !migrate")
@RequestMapping("/api/v1/batches")
class Reconcile {
    final JdbcTemplate db;
    final JobOperator operator;
    final JobRepository repository;
    final PlatformTransactionManager manager;
    final ObjectMapper json;
    final Book book;
    final Api api;

    Reconcile(JdbcTemplate db,JobOperator operator,JobRepository repository,PlatformTransactionManager manager,
              ObjectMapper json, Book book,Api api) {
        this.db=db;
        this.operator=operator;
        this.repository=repository;
        this.manager=manager;
        this.json=json;
        this.book=book;
        this.api=api;
    }

    record Item(int ordinal, UUID payment,long amount,String currency,String observed) {}
    record Observation(long amount,String currency,String status) {}
    record Report(UUID id,String status,long execution) {}

    static Set<String> classify(Item item, Observation[] observations) {
        Set<String> issues=new TreeSet<>();
        if(observations.length==0) issues.add("MISSING");
        if(observations.length>1) issues.add("DUPLICATE");
        for(var o:observations) {
            if(o.amount()!=item.amount() || !item.currency().equals(o.currency())) issues.add("MISMATCH");
            if(o.status().equals("PENDING")) issues.add("OUT_OF_ORDER");
        }
        return issues;
    }

    UUID freeze(Actor a) {
        UUID batch=UUID.randomUUID();
        var tx=new TransactionTemplate(manager);
        tx.executeWithoutResult(s->{
            var rows=db.query("""
                select j.payment,e.amount,j.currency,coalesce((select jsonb_agg(
                    jsonb_build_object('amount',r.amount,'currency',r.currency,'status',r.status)
                    order by received) from receipts r where r.tenant=j.tenant and r.payment=j.payment),'[]')::text
                from journal_transactions j join journal_entries e on e.tenant=j.tenant and e.journal=j.id
                where j.tenant=? and j.action='CAPTURE' and e.side='D'
                order by j.id desc limit 1000""",
                (r,i)->new Item(i+1,r.getObject(1,UUID.class),r.getLong(2),r.getString(3),r.getString(4)),a.tenant());
            require(!rows.isEmpty(),HttpStatus.CONFLICT,"No captures to reconcile");
            db.update("insert into settlement_batches(tenant,id,digest) values(?,?,?)",
                a.tenant(),batch,hash(json.writeValueAsString(rows)));
            db.batchUpdate("""
                insert into settlement_items(tenant,batch,ordinal,payment,expected,currency,observed)
                values(?,?,?,?,?,?,?::jsonb)""",rows,100,(ps,item)->{
                ps.setObject(1,a.tenant());
                ps.setObject(2,batch);
                ps.setInt(3,item.ordinal());
                ps.setObject(4,item.payment());
                ps.setLong(5,item.amount());
                ps.setString(6,item.currency());
                ps.setString(7,item.observed());
            });
            book.audit(a,batch,"SNAPSHOT","Latest captured payments");
        });
        return batch;
    }

    class Reader implements ItemStreamReader<Item> {
        private final UUID tenant,batch;
        private int cursor;
        private Iterator<Item> page=Collections.emptyIterator();
        Reader(UUID tenant,UUID batch) { this.tenant=tenant; this.batch=batch; }
        public void open(ExecutionContext context) { cursor=context.getInt("ordinal",0); }
        public void update(ExecutionContext context) { context.putInt("ordinal",cursor); }
        public Item read() {
            if(!page.hasNext()) {
                page=db.query("""
                    select ordinal,payment,expected,currency,observed::text from settlement_items
                    where tenant=? and batch=? and ordinal>? order by ordinal limit 50""",
                    (r,i)->new Item(r.getInt(1),r.getObject(2,UUID.class),r.getLong(3),r.getString(4),r.getString(5)),
                    tenant,batch,cursor).iterator();
            }
            if(!page.hasNext()) return null;
            Item item=page.next();
            cursor=item.ordinal();
            return item;
        }
    }

    Report run(Actor a, UUID batch, boolean interrupt) throws Exception {
        UUID tenant=a.tenant();
        var info=db.queryForList("select * from settlement_batches where tenant=? and id=?",tenant,batch);
        require(!info.isEmpty(),HttpStatus.NOT_FOUND,"Batch unavailable");
        var row=info.getFirst();
        require(!"COMPLETED".equals(row.get("status")),HttpStatus.CONFLICT,"Batch already completed");
        var params=new JobParametersBuilder().addString("tenant",tenant.toString()).addString("batch",batch.toString())
            .addString("cutoff",row.get("cutoff").toString()).addString("digest",row.get("digest").toString())
            .toJobParameters();
        var step=new StepBuilder("compare",repository).<Item,Item>chunk(5,manager)
            .reader(new Reader(tenant,batch))
            .writer(chunk->{
                for(Item item:chunk) {
                    if(interrupt && item.ordinal()==6) throw new IllegalStateException("Injected after first chunk");
                    for(String issue:classify(item,json.readValue(item.observed(),Observation[].class))) {
                        db.update("""
                            insert into reconciliation_exceptions values(?,?,?,?) on conflict do nothing""",
                            tenant,batch,item.payment(),issue);
                    }
                }
            }).build();
        var job=new JobBuilder("reconciliation",repository).start(step).build();
        var execution=operator.start(job,params);
        String state=execution.getStatus().name();
        db.update("update settlement_batches set status=? where tenant=? and id=?",state,tenant,batch);
        book.audit(a,batch,state,"Reconciliation execution "+execution.getId());
        return new Report(batch,state,execution.getId());
    }

    @PostMapping
    @PreAuthorize("hasRole('CONTROLLER')")
    Report start(HttpServletRequest request) throws Exception {
        Actor actor=api.actor(request);
        return run(actor,freeze(actor),false);
    }

    @PostMapping("/{id}/restart")
    @PreAuthorize("hasRole('CONTROLLER')")
    Report restart(HttpServletRequest request,@PathVariable UUID id) throws Exception {
        return run(api.actor(request),id,false);
    }

    @GetMapping
    List<Map<String,Object>> batches(HttpServletRequest r) {
        return db.queryForList("""
            select b.*, (select count(*) from settlement_items i where i.tenant=b.tenant and i.batch=b.id) as items,
            (select count(*) from reconciliation_exceptions e where e.tenant=b.tenant and e.batch=b.id) as issues
            from settlement_batches b where tenant=? order by cutoff desc limit 40""",api.actor(r).tenant());
    }

    @GetMapping("/{id}/exceptions")
    List<Map<String,Object>> exceptions(HttpServletRequest r,@PathVariable UUID id) {
        return db.queryForList("""
            select e.payment,e.classification,i.currency,i.expected,i.observed::text as observed
            from reconciliation_exceptions e join settlement_items i using(tenant,batch,payment)
            where e.tenant=? and e.batch=? order by ordinal,classification limit 1000""",api.actor(r).tenant(),id);
    }

    @GetMapping(value="/{id}/export",produces="text/csv")
    String export(HttpServletRequest r,@PathVariable UUID id) {
        StringBuilder result=new StringBuilder("payment,classification,currency,expected_minor\r\n");
        for(var row:exceptions(r,id)) {
            // UUID, internal enum, ISO code and positive integer only.
            result.append(row.get("payment")).append(',').append(row.get("classification")).append(',')
                .append(row.get("currency")).append(',').append(row.get("expected")).append("\r\n");
        }
        return result.toString();
    }
}
