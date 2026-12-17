import { z } from 'zod'

// The Content-Security-Policy forbids eval, which zod probes for when a schema is
// created, so this module has to be imported before any that defines one.
z.config({ jitless: true })
