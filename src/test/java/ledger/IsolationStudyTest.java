package ledger;

import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.dao.DataAccessException;
import static org.junit.jupiter.api.Assertions.*;
import static ledger.Book.*;

@SpringBootTest
@EnabledIfEnvironmentVariable(named="ISOLATION_STUDY",matches="true")
class IsolationStudyTest {
    @Autowired Book book;
    @Autowired JdbcTemplate db;
    @Autowired PlatformTransactionManager manager;
    final Actor actor=new Actor(UUID.randomUUID(),"study",UUID.randomUUID());

    UUID open(long balance) {
        return book.open(actor,UUID.randomUUID().toString(),new Opening(UUID.randomUUID().toString(),"USD",balance)).id();
    }

    @Test void compare() throws Exception {
        db.update("insert into tenants values(?,?)",actor.tenant(),"Study "+actor.tenant());
        for(String type:List.of("FUNDING","RESERVED","CLEARING")) {
            db.update("insert into accounts(tenant,id,name,kind,currency) values(?,?,?,?,'USD')",
                actor.tenant(),UUID.randomUUID(),type,type);
        }
        UUID destination=open(0);
        for(int clients:List.of(1,8,32)) {
            for(int isolation:List.of(TransactionDefinition.ISOLATION_READ_COMMITTED,
                    TransactionDefinition.ISOLATION_SERIALIZABLE)) {
                measure(destination,clients,isolation);
            }
        }
        var random=new Random(4096);
        var accounts=new ArrayList<UUID>();
        long[] remaining=new long[100];
        Arrays.fill(remaining,100000);
        for(int i=0;i<100;i++) accounts.add(open(remaining[i]));
        long start=System.nanoTime();
        for(int i=0;i<10000;i++) {
            int from=random.nextInt(100),to=(from+1+random.nextInt(99))%100;
            long amount=random.nextLong(1,101);
            book.reserve(actor,"fixture-"+i,new Transfer(accounts.get(from),accounts.get(to),amount,Scenario.MISSING));
            remaining[from]-=amount;
        }
        for(int i=0;i<100;i++) assertEquals(remaining[i],balance(accounts.get(i)));
        assertEquals(0L,db.queryForObject("""
            select count(*) from (select j.id,count(e.side) legs,sum(case side when 'D' then amount else -amount end) net
            from journal_transactions j left join journal_entries e on j.tenant=e.tenant and j.id=e.journal
            where j.tenant=? group by j.id having count(e.side)<>2 or sum(case side when 'D' then amount else -amount end)<>0) bad""",
            Long.class,actor.tenant()));
        System.out.printf("fixture tenant=%s accounts=100 seed=4096 reservations=10000 elapsedMs=%d drift=0%n",
            actor.tenant(),(System.nanoTime()-start)/1000000);
    }

    long balance(UUID id) {
        return db.queryForObject("select balance from accounts where tenant=? and id=?",Long.class,actor.tenant(),id);
    }

    void measure(UUID destination,int clients,int isolation) throws Exception {
        UUID from=open(10);
        var tx=new TransactionTemplate(manager);
        tx.setIsolationLevel(isolation);
        var retries=new AtomicInteger();
        var failures=new AtomicInteger();
        var successful=new AtomicInteger();
        var rejected=new AtomicInteger();
        var durations=new ConcurrentLinkedQueue<Long>();
        try(var pool=Executors.newFixedThreadPool(clients)) {
            var calls=new ArrayList<Callable<Void>>();
            for(int i=0;i<64;i++) calls.add(()->{
                String key=UUID.randomUUID().toString();
                long start=System.nanoTime();
                for(int attempt=0;attempt<6;attempt++) {
                    try {
                        tx.execute(s->book.reserve(actor,key,new Transfer(from,destination,1,Scenario.MISSING)));
                        successful.incrementAndGet();
                        break;
                    } catch(DataAccessException ex) {
                        String sql=((java.sql.SQLException)ex.getMostSpecificCause()).getSQLState();
                        if("P0001".equals(sql)) {rejected.incrementAndGet();break;}
                        if(!"40001".equals(sql)) throw ex;
                        failures.incrementAndGet();
                        if(attempt==5)break;
                        retries.incrementAndGet();
                        Thread.sleep((1L<<attempt)+ThreadLocalRandom.current().nextInt(5));
                    }
                }
                durations.add((System.nanoTime()-start)/1000000);
                return null;
            });
            for(var task:pool.invokeAll(calls))task.get();
        }
        var sorted=durations.stream().sorted().toList();
        System.out.printf("isolation=%s clients=%d accepted=%d rejected=%d serializationFailures=%d retries=%d exhausted=%d p50ms=%d p95ms=%d%n",
            isolation==TransactionDefinition.ISOLATION_SERIALIZABLE?"SERIALIZABLE":"READ_COMMITTED",clients,
            successful.get(),rejected.get(),failures.get(),retries.get(),failures.get()-retries.get(),sorted.get(31),sorted.get(60));
        assertEquals(10,successful.get());
        assertEquals(0,balance(from));
    }
}
