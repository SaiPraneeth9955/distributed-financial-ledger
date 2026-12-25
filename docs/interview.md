# Interview notes

**Why is a transfer more than two balance updates?** The journal explains each change, and the balance projection is derived from the legs. Reversal preserves the original settlement and creates a second balanced transaction. A customer credit increases its liability balance. A funding debit increases the simulated asset.

**How does Java prevent financial rounding errors?** The API accepts long minor units. The client parses decimal text into BigInt and validates the upper limit before converting to a safe number. Large balances travel as strings. PostgreSQL bigint arithmetic fails on overflow, rolling back the transaction.

**What guarantees does Spring provide?** Dependency injection supplies the repository, mapper and transaction manager. MVC binds request bodies. Security authenticates sessions and checks role annotations. A transactional proxy wraps each public Book command. Internal helper calls participate in that existing transaction. Accessing fields on a proxy directly can bypass the target object, which surfaced during receipt testing.

**Why use JPA and JDBC together?** Hibernate maps immutable account views for bounded reads. A single entity query avoids lazy association loading. JDBC makes posting, lock order and chunk writes explicit. The JPA transaction manager shares the configured datasource with JDBC.

**What does ACID mean here?** Atomicity commits both legs and the outbox together. Consistency depends on constraints and the restricted posting function. Isolation keeps concurrent debits from reusing funds. Durability relies on PostgreSQL and retained volumes. Kafka is outside this transaction.

**Why use sorted locks?** Concurrent operations can touch the same accounts in opposite directions. A stable lock order limits cycles. FOR NO KEY UPDATE also avoids blocking compatible foreign-key locks. Serializable transactions instead detect dependencies and may abort. A retry must repeat the entire transaction. The deployed code uses READ COMMITTED.

**How is concurrency bounded?** Tomcat limits concurrent request threads. Hikari controls database connections. The worker splits three Kafka partitions across three listeners. The tests use an executor to contend on one balance. The JVM heap limits constrain managed objects, while native memory and thread stacks also count toward the container limit.

**What happens after a lost acknowledgement?** A unique idempotency record stores the original response. The relay can publish again after a crash. The inbox prevents the worker from applying an event twice. The receipt identity protects the API even when the worker fails before the inbox commit. This is at-least-once delivery with deduplicated effects.

**What does Spring Batch restart?** A job instance is identified by its parameters. A failed execution can start a new execution with the same instance. A five-item chunk commits writes and the checkpoint. The reconciliation reader resumes from the committed ordinal. A unique exception key protects against duplication.

**How do you explain the query plan?** The original relay anti-join repeatedly scanned and sorted the backlog. The updated query uses a partial ordered index and indexed predecessor checks. Selecting 128 heads amortizes the network and database costs. The first query still incurred JIT overhead, so the local API pool disables JIT.

**What evidence would you show?** Start with the restored aggregate checks, the independent accounting oracle and the interruption script. Show the failed Batch execution and its restart. Discuss the baseline backlog and distinguish the measured synchronous reservation throughput from settlement throughput.

**What would you harden before deploying?** Add authenticated broker transport, separate partner signing from the worker, monitor aged reservations and establish a recovery policy for abandoned Batch jobs. These are design considerations beyond the local implementation.
**Did indexing improve throughput?** The strongest evidence concerns queue stability. The original relay ended at 135,396 unpublished events. The optimized run ended at nine. At 32 clients, the latter two baseline runs had higher request rates. The 32-client warmup also exposed pool exhaustion. A good explanation distinguishes a faster synchronous response from a system that keeps up with its own downstream work.

**Why did a settled payment require replay?** A durable commit can precede the broker acknowledgement. The worker retried the signed submission while the API restarted. The receipt key prevented a second posting. Two versions eventually entered quarantine. Ordered replay restored the inbox without changing the financial effect.

