import { z } from "zod";

// Skip Zod's Function constructor probe before client schemas initialize under CSP.
z.config({ jitless: true });
