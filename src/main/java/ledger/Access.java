package ledger;

import java.util.*;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import org.springframework.boot.ApplicationRunner;
import org.springframework.context.annotation.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.core.userdetails.*;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.web.*;
import org.springframework.security.web.csrf.CsrfFilter;
import org.springframework.web.filter.OncePerRequestFilter;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.transaction.support.TransactionTemplate;
import org.slf4j.*;
import jakarta.servlet.*;
import jakarta.servlet.http.*;
import java.io.IOException;

@Configuration
@Profile("!worker & !migrate")
@EnableMethodSecurity
class Access {
    @Bean BCryptPasswordEncoder encoder() { return new BCryptPasswordEncoder(12); }

    @Bean UserDetailsService users(JdbcTemplate db) {
        return name -> db.query("""
            select login,password_hash,role from users u join memberships m on m.actor=u.id where login=?""",
            (r,i)->User.withUsername(r.getString(1)).password(r.getString(2)).roles(r.getString(3)).build(),name)
            .stream().findFirst().orElseThrow(()->new UsernameNotFoundException("Unknown login"));
    }

    @Bean ApplicationRunner demo(JdbcTemplate db, BCryptPasswordEncoder encoder, TransactionTemplate tx,
                                 @Value("${DEMO_PASSWORD}") String password, Book book) {
        return args -> tx.executeWithoutResult(status -> {
            if (db.queryForObject("select count(*) from tenants",Long.class)>0) return;
            String hash = encoder.encode(password);
            for (String org : List.of("north","south")) {
                UUID tenant = UUID.nameUUIDFromBytes(org.getBytes(java.nio.charset.StandardCharsets.UTF_8));
                db.update("insert into tenants values(?,?)",tenant,org);
                for (String role : List.of("CONTROLLER","OPERATOR","AUDITOR")) {
                    UUID id = UUID.randomUUID();
                    db.update("insert into users values(?,?,?)",id,org+"."+role.toLowerCase(Locale.ROOT),hash);
                    db.update("insert into memberships values(?,?,?)",tenant,id,role);
                }
                for (String c : Book.CURRENCIES) {
                    for (String type : List.of("RESERVED","CLEARING","FUNDING")) {
                        db.update("insert into accounts(tenant,id,name,kind,currency) values(?,?,?,?,?)",
                            tenant,UUID.randomUUID(),c+" "+type,type,c);
                    }
                }
                var actor = new Book.Actor(tenant,"seed",UUID.randomUUID());
                book.open(actor,"opening-1",new Book.Opening("Operating cash","USD",2500000));
                book.open(actor,"opening-2",new Book.Opening("Supplier payments","USD",370000));
                book.open(actor,"opening-3",new Book.Opening("Payroll reserve","USD",1250000));
                book.open(actor,"opening-4",new Book.Opening("Euro treasury","EUR",770000));
            }
        });
    }

    @Bean SecurityFilterChain security(HttpSecurity http, @Value("${ledger.origin:http://localhost:8080}") String origin)
            throws Exception {
        return http.authorizeHttpRequests(a->a
                .requestMatchers("/","/index.html","/assets/**","/csrf","/api/v1/session","/login","/internal/receipt","/error").permitAll()
                .requestMatchers("/actuator/**").hasRole("CONTROLLER")
                .anyRequest().authenticated())
            .headers(h->h.contentSecurityPolicy(c->c.policyDirectives("default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")))
            .csrf(c->c.ignoringRequestMatchers("/internal/receipt"))
            .requestCache(c->c.disable())
            .formLogin(f->f.loginPage("/login").successHandler((r,s,a)->s.setStatus(204))
                .failureHandler((r,s,e)->s.setStatus(401)))
            .logout(l->l.logoutSuccessHandler((r,s,a)->s.setStatus(204)))
            .exceptionHandling(e->e.authenticationEntryPoint((r,s,x)->s.setStatus(401)))
            .addFilterBefore(new Trace(origin),CsrfFilter.class)
            .build();
    }

    static class Trace extends OncePerRequestFilter {
        private final String origin;
        private final AtomicLong window = new AtomicLong();
        private final AtomicInteger logins = new AtomicInteger();
        private final Logger log = LoggerFactory.getLogger(Trace.class);

        Trace(String origin) { this.origin=origin; }

        @Override protected void doFilterInternal(HttpServletRequest r, HttpServletResponse s, FilterChain chain)
                throws ServletException, IOException {
            UUID id = UUID.randomUUID();
            r.setAttribute("trace",id);
            s.setHeader("X-Request-ID",id.toString());
            String site = r.getHeader("Origin");
            if (site!=null && !origin.equals(site)) { s.setStatus(403); return; }
            if (r.getRequestURI().equals("/login")) {
                long minute = System.currentTimeMillis()/60000;
                if (window.getAndSet(minute)!=minute) logins.set(0);
                if (logins.incrementAndGet()>30) { s.setStatus(429); return; }
            }
            long start = System.nanoTime();
            try { chain.doFilter(r,s); }
            finally {
                log.info("request={} method={} status={} elapsedMs={}",id,r.getMethod(),s.getStatus(),
                    (System.nanoTime()-start)/1000000);
            }
        }
    }
}
