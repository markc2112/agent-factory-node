# Decision records

One file per significant design decision: a choice between real options, or a rule that is easy to break by accident. Read them before changing the code they describe.

`factory-run.mjs` drafts new records at close-out from the change's `design.md` and the owner's summary. The owner edits or rejects each draft before it is committed. Records can also be written by hand.

## Format

File name: `NNNN-short-title.md`, numbered in order.

```
# N. Short title

Date: YYYY-MM-DD
Status: Accepted
Approved by: <name> (optional; use it for decisions approved outside the factory, such as an architecture review)
Supersedes: <number> (only when it replaces an earlier record)
Change: <OpenSpec change name, if it came from one>

## Context
What made a decision necessary.

## Options considered
The real alternatives, each in a sentence or two.

## Decision
What was chosen.

## Consequences
What follows from it, including what is now easy to break.
```

A record is never rewritten. When a decision changes, add a new record and set the old one's status to `Superseded by N`.
