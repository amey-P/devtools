# Release verification plan

This plan describes a small release of the peruse browser review surface.

## Steps

- Run the isolated web server and check its health.
- Publish a document through the real bridge.
- Confirm decisions and notes are written to disk.

## Storage choice

```choice
Which storage backend should the verification fixture use?
- SQLite: zero setup, stored beside the run
- Postgres: durable, needs a server
```

## Notes

The evidence folder must survive cleanup of the runtime directory.
