package ledger;

import java.time.Duration;
import java.util.*;
import java.util.concurrent.TimeUnit;
import org.apache.kafka.clients.consumer.KafkaConsumer;
import org.apache.kafka.common.serialization.StringDeserializer;
import org.junit.jupiter.api.Test;
import org.springframework.batch.core.repository.JobRepository;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest
class FeasibilityTest {
    @Autowired JdbcTemplate db;
    @Autowired PlatformTransactionManager manager;
    @Autowired JobRepository jobs;
    @Autowired KafkaTemplate<String,String> kafka;

    @Test void realServices() throws Exception {
        var tx = new TransactionTemplate(manager);
        UUID probe=UUID.randomUUID();
        UUID tenant=db.queryForObject("select id from tenants where name='north'",UUID.class);
        var insert="insert into audit_records(tenant,actor,action,reason,subject,correlation) values(?,'smoke','PROBE',?,?,?)";
        tx.executeWithoutResult(s -> db.update(insert,tenant,"commit",probe,probe));
        tx.executeWithoutResult(s -> {
            db.update(insert,tenant,"rollback",probe,probe);
            s.setRollbackOnly();
        });
        assertEquals(List.of("commit"),db.queryForList("select reason from audit_records where subject=?",String.class,probe));
        assertNotNull(jobs);
        assertNotNull(db.queryForObject("select count(*) from batch_job_instance",Long.class));
        String token = UUID.randomUUID().toString();
        String topic = "smoke-"+token;
        kafka.send(topic, token, token).get(15,TimeUnit.SECONDS);
        try (var consumer = new KafkaConsumer<String,String>(Map.of("bootstrap.servers","kafka:9092",
                "group.id",token,"auto.offset.reset","earliest"),new StringDeserializer(),new StringDeserializer())) {
            consumer.subscribe(List.of(topic));
            var records = consumer.poll(Duration.ofSeconds(25));
            assertEquals(1,records.count());
            assertEquals(token,records.iterator().next().value());
        }
        System.out.println("Commit, rollback, Batch metadata and Kafka verified. "+db.queryForObject("select version()",String.class));
    }
}
