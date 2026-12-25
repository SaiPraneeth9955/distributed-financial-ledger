package ledger;

import java.util.*;
import java.util.concurrent.TimeUnit;
import org.springframework.context.annotation.*;
import org.springframework.scheduling.annotation.*;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.kafka.config.TopicBuilder;
import org.apache.kafka.clients.admin.NewTopic;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.security.MessageDigest;
import static ledger.Book.*;

@Component
@Profile("!worker & !migrate")
@EnableScheduling
class Relay {
    static final String TOPIC="payments.v1";
    private final JdbcTemplate db;
    private final KafkaTemplate<String,String> kafka;
    private final TransactionTemplate tx;
    Relay(JdbcTemplate db, KafkaTemplate<String,String> kafka, TransactionTemplate tx) {
        this.db=db;
        this.kafka=kafka;
        this.tx=tx;
    }

    @Bean NewTopic paymentsTopic() { return TopicBuilder.name(TOPIC).partitions(3).replicas(1).build(); }

    @Scheduled(fixedDelay=350)
    void tick() {
        for(int i=0;i<8;i++) {
            if(!Boolean.TRUE.equals(tx.execute(s->publish()))) break;
        }
    }

    boolean publish() {
        var rows=db.queryForList("""
            select id,aggregate,body::text as body from outbox_events o
            where published is null and not dead and due<=now()
            and (select count(*) from outbox_events prev where prev.tenant=o.tenant
                and prev.aggregate=o.aggregate and prev.version<o.version and prev.published is null)=0
            order by created,id limit 128 for update skip locked""");
        if(rows.isEmpty()) return false;
        var deliveries=new ArrayList<java.util.concurrent.CompletableFuture<?>>();
        try {
            for(var row:rows) {
                deliveries.add(kafka.send(TOPIC,row.get("aggregate").toString(),(String)row.get("body")));
            }
            java.util.concurrent.CompletableFuture.allOf(deliveries.toArray(java.util.concurrent.CompletableFuture[]::new))
                .get(12,TimeUnit.SECONDS);
        } catch(Exception failure) {
            if(failure instanceof InterruptedException) Thread.currentThread().interrupt();
            db.update("""
                update outbox_events set attempts=attempts+1,dead=attempts>=7,
                due=now()+interval '1 second'*(power(2,attempts)+random()) where id=any(?::uuid[])""",ids(rows));
            return false;
        }
        Fault.hit("published",rows.getFirst().get("id"));
        db.update("update outbox_events set published=clock_timestamp() where id=any(?::uuid[])",ids(rows));
        return true;
    }

    private String ids(List<Map<String,Object>> rows) {
        return rows.stream().map(r->r.get("id").toString()).collect(java.util.stream.Collectors.joining(",","{","}"));
    }
}

@RestController
@Profile("!worker & !migrate")
class Webhook {
    private final Book book;
    private final tools.jackson.databind.ObjectMapper json;
    private final String workerKey;
    private final String partnerKey;
    Webhook(Book book,tools.jackson.databind.ObjectMapper json,@Value("${WORKER_KEY}") String workerKey,@Value("${PARTNER_KEY}") String partnerKey) {
        this.book=book;
        this.json=json;
        this.workerKey=workerKey;
        this.partnerKey=partnerKey;
    }

    static String sign(String secret, long time, UUID nonce, String body) {
        try {
            var mac=Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8),"HmacSHA256"));
            return HexFormat.of().formatHex(mac.doFinal((time+"."+nonce+"."+body).getBytes(StandardCharsets.UTF_8)));
        } catch(java.security.GeneralSecurityException ex) { throw new IllegalStateException(ex); }
    }

    static boolean matches(String expected,String actual) {
        return MessageDigest.isEqual(expected.getBytes(StandardCharsets.UTF_8),actual.getBytes(StandardCharsets.UTF_8));
    }

    @PostMapping(path="/internal/receipt",consumes="application/json")
    Result receipt(@RequestHeader("X-Worker") String worker,@RequestHeader("X-Time") long time,
                   @RequestHeader("X-Nonce") UUID nonce,@RequestHeader("X-Signature") String signature,
                   @RequestBody String body) {
        long now=Instant.now().getEpochSecond();
        require(body.length()<4096 && time>=now-60 && time<=now+60 && matches(workerKey,worker)
            && matches(sign(partnerKey,time,nonce,body),signature),HttpStatus.UNAUTHORIZED,"Invalid delivery");
        Receipt receipt;
        try { receipt=json.readValue(body,Receipt.class); }
        catch (tools.jackson.core.JacksonException ex) {
            throw new org.springframework.web.server.ResponseStatusException(HttpStatus.BAD_REQUEST,"Invalid receipt");
        }
        require(receipt!=null,HttpStatus.BAD_REQUEST,"Invalid receipt");
        Result result=book.receive(new Actor(receipt.tenant(),"settlement-worker",nonce),nonce,receipt);
        Fault.hit("receipt-submitted",receipt.receipt());
        return result;
    }
}
