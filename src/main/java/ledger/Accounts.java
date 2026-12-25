package ledger;

import java.util.UUID;
import jakarta.persistence.*;
import org.springframework.data.repository.Repository;
import org.springframework.data.domain.Pageable;
import java.util.List;
import org.hibernate.annotations.Immutable;

@Entity
@Immutable
@Table(name="accounts")
@IdClass(Account.Key.class)
class Account {
    record Key(UUID tenant, UUID id) implements java.io.Serializable {}
    @Id UUID tenant;
    @Id UUID id;
    String name;
    String currency;
    String kind;
    String status;
    long balance;
    long version;

    View view() { return new View(id,name,currency,kind,status,Long.toString(balance),version); }
    record View(UUID id,String name,String currency,String kind,String status,String balance,long version) {}
}

interface Accounts extends Repository<Account,Account.Key> {
    List<Account> findByTenantOrderByName(UUID tenant, Pageable page);
    java.util.Optional<Account> findByTenantAndId(UUID tenant,UUID id);
}
