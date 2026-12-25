package ledger;

import java.nio.file.Files;
import java.nio.file.Path;
import java.io.IOException;

/** Process-local opt-in. Only the isolated fault harness mounts the control directory. */
final class Fault {
    private static final boolean ENABLED = Boolean.getBoolean("ledger.localFaultTests");
    private static final Path ROOT = Path.of("/fault-tests");

    static void hit(String boundary, Object identity) {
        if (!ENABLED) return;
        Path marker = ROOT.resolve(boundary);
        if (!Files.exists(marker)) return;
        try {
            Files.move(marker,ROOT.resolve(boundary+".hit"));
            System.out.println("FAULT "+boundary+" "+identity);
            System.out.flush();
            Runtime.getRuntime().halt(86);
        } catch(IOException ex) {
            throw new IllegalStateException(ex);
        }
    }

    static void checkDelivery() {
        if(ENABLED && Files.exists(ROOT.resolve("refuse-delivery")))
            throw new IllegalStateException("Injected delivery failure");
    }
}
