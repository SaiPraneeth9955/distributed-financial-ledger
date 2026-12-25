package ledger;

import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.server.ResponseStatusException;
import static ledger.Book.*;
import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest
class BookTest {
    @Autowired Book book;
    @Autowired JdbcTemplate db;
    @Autowired Reconcile batches;
    @Autowired org.springframework.transaction.support.TransactionTemplate tx;
    final Actor actor = new Actor(UUID.nameUUIDFromBytes("north".getBytes()),"test",UUID.randomUUID());
    String key() { return UUID.randomUUID().toString(); }
    UUID account(long amount) {
        return book.open(actor,key(),new Opening(key(),"USD",amount)).id();
    }

    @Test void duplicateAndOverspend() throws Exception {
        UUID from=account(100), to=account(0);
        var transfer=new Transfer(from,to,10,Scenario.SUCCESS);
        String token=key();
        try(var pool=Executors.newFixedThreadPool(8)) {
            var calls=new ArrayList<Callable<Result>>();
            for(int i=0;i<100;i++) calls.add(()->book.reserve(actor,token,transfer));
            var results=pool.invokeAll(calls);
            Result first=results.getFirst().get();
            for(var result:results) assertEquals(first,result.get());
            assertThrows(ResponseStatusException.class,()->book.reserve(actor,token,new Transfer(from,to,11,Scenario.SUCCESS)));
            var debits=new ArrayList<Callable<Boolean>>();
            for(int i=0;i<32;i++) debits.add(()->{
                try { book.reserve(actor,key(),transfer); return true; }
                catch(DataAccessException ex) {
                    assertEquals("P0001",((java.sql.SQLException)ex.getMostSpecificCause()).getSQLState(),ex.getMessage());
                    return false;
                }
            });
            int succeeded=0;
            for(var result:pool.invokeAll(debits)) if(result.get()) succeeded++;
            assertEquals(9,succeeded);
        }
        assertEquals(0,db.queryForObject("select balance from accounts where tenant=? and id=?",Long.class,actor.tenant(),from));
        oracle();
    }

    @Test void reversalAndPermissions() {
        UUID from=account(100),to=account(0);
        var id=book.reserve(actor,key(),new Transfer(from,to,70,Scenario.SUCCESS)).id();
        assertThrows(ResponseStatusException.class,()->book.reverse(actor,key(),id,"early"));
        book.capture(actor,key(),id);
        var receipt=new Receipt(actor.tenant(),id,UUID.randomUUID(),70,"USD","ACCEPTED");
        book.receive(actor,UUID.randomUUID(),receipt);
        book.receive(actor,UUID.randomUUID(),receipt);
        book.reverse(actor,key(),id,"duplicate order");
        assertThrows(ResponseStatusException.class,()->book.reverse(actor,key(),id,"again"));
        assertThrows(DataAccessException.class,()->db.update("delete from journal_entries where false"));
        assertThrows(DataAccessException.class,()->db.update("update accounts set balance=0 where false"));
        assertEquals(4,db.queryForObject("select count(*) from journal_transactions where payment=?",Integer.class,id));
        oracle();
    }

    @Test void tenantAndBounds() {
        var other=new Actor(UUID.nameUUIDFromBytes("south".getBytes()),"test",UUID.randomUUID());
        UUID from=account(200),to=account(0);
        assertThrows(ResponseStatusException.class,()->book.reserve(other,key(),new Transfer(from,to,1,Scenario.SUCCESS)));
        for(long n:List.of(Long.MIN_VALUE,-1L,0L,MAX+1,Long.MAX_VALUE))
            assertThrows(ResponseStatusException.class,()->book.reserve(actor,key(),new Transfer(from,to,n,Scenario.SUCCESS)));
    }

    @Test void committedChunkRestart() throws Exception {
        Actor south=new Actor(UUID.nameUUIDFromBytes("south".getBytes()),"test",UUID.randomUUID());
        String name=key();
        UUID from=book.open(south,key(),new Opening(name,"USD",500)).id();
        UUID to=book.open(south,key(),new Opening(key(),"USD",0)).id();
        Set<UUID> missing=new HashSet<>();
        for(int i=0;i<12;i++) {
            var p=book.reserve(south,key(),new Transfer(from,to,5,Scenario.MISSING));
            book.capture(south,key(),p.id());
            missing.add(p.id());
        }
        UUID batch=batches.freeze(south);
        Long before=db.queryForObject("select count(*) from journal_entries where tenant=?",Long.class,south.tenant());
        var failed=batches.run(south,batch,true);
        assertEquals("FAILED",failed.status());
        assertEquals(5,db.queryForObject("select count(*) from reconciliation_exceptions where batch=?",Integer.class,batch));
        var resumed=batches.run(south,batch,false);
        assertEquals("COMPLETED",resumed.status());
        assertEquals(1,db.queryForObject("""
            select count(distinct job_instance_id) from batch_job_execution where job_execution_id in (?,?)""",
            Integer.class,failed.execution(),resumed.execution()));
        var issues=db.queryForList("select payment from reconciliation_exceptions where batch=? and classification='MISSING'",
            UUID.class,batch);
        assertTrue(issues.containsAll(missing));
        assertEquals(issues.size(),db.queryForObject("select count(*) from reconciliation_exceptions where batch=?",Integer.class,batch));
        assertEquals(before,db.queryForObject("select count(*) from journal_entries where tenant=?",Long.class,south.tenant()));
        System.out.printf("Batch %s executions %d and %d, first chunk 5, total %d missing, journal unchanged%n",
            batch,failed.execution(),resumed.execution(),issues.size());
    }

    @Test void interruptedPosting() {
        UUID from=account(50),to=account(0);
        String token=key();
        tx.executeWithoutResult(status->{
            book.reserve(actor,token,new Transfer(from,to,50,Scenario.MISSING));
            status.setRollbackOnly();
        });
        assertEquals(50,db.queryForObject("select balance from accounts where id=?",Long.class,from));
        assertEquals(0,db.queryForObject("select count(*) from payment_intents where source=?",Long.class,from));
        assertEquals(0,db.queryForObject("select count(*) from idempotency_records where request_key=?",Long.class,token));
        oracle();
    }

    @Test void seededRoundTrips() {
        for(int seed=0;seed<30;seed++) {
            Random random=new Random(seed);
            long units=random.nextLong(1,MAX+1);
            UUID from=account(units),to=account(0);
            String token=key();
            var transfer=new Transfer(from,to,units,Scenario.MISSING);
            var p=book.reserve(actor,token,transfer);
            assertEquals(p,book.reserve(actor,token,transfer));
            book.capture(actor,key(),p.id());
            book.receive(actor,UUID.randomUUID(),new Receipt(actor.tenant(),p.id(),UUID.randomUUID(),units,"USD","ACCEPTED"));
            book.reverse(actor,key(),p.id(),"Round trip");
            assertEquals(units,db.queryForObject("select balance from accounts where id=?",Long.class,from));
            assertEquals(0,db.queryForObject("select balance from accounts where id=?",Long.class,to));
        }
        oracle();
    }

    void oracle() {
        assertEquals(0,db.queryForObject("""
            select count(*) from (select j.tenant,j.id,j.currency from journal_transactions j
            left join journal_entries e on e.tenant=j.tenant and e.journal=j.id
            group by j.tenant,j.id,j.currency having count(*)<>2 or sum(case side when 'D' then amount else -amount end)<>0) bad""",Long.class));
        assertEquals(0,db.queryForObject("""
            select count(*) from accounts a left join
            (select tenant,account,sum(case side when 'D' then -amount else amount end) as total
            from journal_entries group by tenant,account) x on x.tenant=a.tenant and x.account=a.id
            where a.balance<>coalesce(case when a.kind='FUNDING' then -x.total else x.total end,0)""",Long.class));
    }
}
