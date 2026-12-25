package ledger;

import com.github.tomakehurst.wiremock.WireMockServer;
import static com.github.tomakehurst.wiremock.client.WireMock.*;
import java.net.URI;
import java.net.http.HttpTimeoutException;
import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static ledger.Book.*;

class ContractTest {
    final ObjectMapper json = new ObjectMapper();
    final UUID tenant=UUID.randomUUID(), payment=UUID.randomUUID(), nonce=UUID.randomUUID();
    final String partner="fixture-only";
    final String worker="worker-fixture";

    @Test void signedDelivery() {
        Book book=mock(Book.class);
        var endpoint=new Webhook(book,json,worker,partner);
        long now=Instant.now().getEpochSecond();
        var receipt=new Receipt(tenant,payment,UUID.randomUUID(),123,"USD","ACCEPTED");
        String body=json.writeValueAsString(receipt);
        String signature=Webhook.sign(partner,now,nonce,body);
        assertThrows(ResponseStatusException.class,()->endpoint.receipt(worker,now,nonce,signature,body+" "));
        assertThrows(ResponseStatusException.class,()->endpoint.receipt(worker,now-90,nonce,
            Webhook.sign(partner,now-90,nonce,body),body));
        assertThrows(ResponseStatusException.class,()->endpoint.receipt("wrong",now,nonce,signature,body));
        verifyNoInteractions(book);
        endpoint.receipt(worker,now,nonce,signature,body);
        verify(book).receive(new Actor(tenant,"settlement-worker",nonce),nonce,receipt);
    }

    @Test void rejectBadEvent() {
        var payload=new Payload(100,"USD",Scenario.SUCCESS,"PENDING");
        var event=new Event(UUID.randomUUID(),"payment.PENDING",1,tenant,payment,4,Instant.now().toString(),nonce,payload);
        Worker.validate(event,payment.toString());
        assertThrows(IllegalArgumentException.class,()->Worker.validate(event,"wrong"));
        var invalid=new Event(event.eventId(),event.eventType(),2,tenant,payment,4,event.occurredAt(),nonce,payload);
        assertThrows(IllegalArgumentException.class,()->Worker.validate(invalid,payment.toString()));
        var skipped=new Event(event.eventId(),event.eventType(),1,tenant,payment,7,event.occurredAt(),nonce,payload);
        assertThrows(IllegalArgumentException.class,()->Worker.validate(skipped,payment.toString()));
    }

    @Test void partnerFailure() throws Exception {
        WireMockServer remote=new WireMockServer(0);
        remote.start();
        try {
            var workerClient=new Worker(null,null,json,worker,partner,URI.create(remote.baseUrl()+"/receipt"));
            remote.stubFor(post("/receipt").willReturn(ok("broken")));
            assertThrows(RuntimeException.class,()->workerClient.deliver("{}"));
            remote.resetAll();
            remote.stubFor(post("/receipt").willReturn(aResponse().withStatus(503)));
            assertThrows(IllegalStateException.class,()->workerClient.deliver("{}"));
            remote.resetAll();
            remote.stubFor(post("/receipt").willReturn(ok().withFixedDelay(6000)));
            assertThrows(HttpTimeoutException.class,()->workerClient.deliver("{}"));
        } finally {remote.stop();}
    }

    @Test void classify() {
        var item=new Reconcile.Item(1,payment,100,"USD","[]");
        var match=new Reconcile.Observation(100,"USD","ACCEPTED");
        var wrong=new Reconcile.Observation(101,"USD","PENDING");
        assertEquals(java.util.Set.of(),Reconcile.classify(item,new Reconcile.Observation[]{match}));
        assertEquals(java.util.Set.of("DUPLICATE","OUT_OF_ORDER","MISMATCH"),
            Reconcile.classify(item,new Reconcile.Observation[]{match,wrong}));
    }
}
