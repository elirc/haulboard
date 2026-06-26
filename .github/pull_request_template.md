Author:

## What

## Why

## How to test

## Notes for the reviewer

- [ ] New tenant queries use `scopeToTenant` and have a test with two customers
- [ ] Calls to other systems have a timeout and a retry rule
- [ ] Handlers cope with duplicates and with events out of order
- [ ] Migrations are safe on a large table
- [ ] Docs match the change
