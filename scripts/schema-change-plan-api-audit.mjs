// The record-engine audit builds a real published application, exercises
// optimistic record mutations, then runs a complete schema-plan lifecycle with
// a one-row batch to prove resumability and release activation.
await import('./record-engine-api-audit.mjs');
