---
sidebar_position: 5.5
---

# Purchase orders

A purchase order is what you send a supplier to order goods or services. Its addressee is a client
flagged as a supplier, and it is sent by email.

## Actions

- **Save draft** - keep the order as a **Draft**, editable. No longer offered once the order is
  being sent, **Sent** or **Cancelled**: cancel a sent order to withdraw it. A **Send failed** order
  can still be corrected
- **Send** - email the order to the supplier, its PDF attached. The recipient is pre-filled from the
  supplier's contact email and can be changed. Sending gives the order its number
- **Cancel** - once **Sent** or **Send failed**, mark the order cancelled
- **Delete** - available only on a **Draft**, after a confirmation; see below

## Deleting a draft

Choose **Delete** in a draft order's row menu or on its own page, then confirm: the draft is removed
permanently. The delete is refused while a goods receipt or a received invoice names the order;
delete that document, or remove its link to the order, first.

A goods receipt recorded by mistake is cancelled from its row menu or its own page (**Cancel**). It
keeps its number, stays listed and no longer counts in the three-way match.

:::info[Why a sent purchase order cannot be deleted]
Sending a purchase order gives it a number, and a numbered order is never deleted, even if a failed
send is edited back into a draft afterwards: **Delete** is not offered, and the server refuses it even
when asked directly through the API. Cancel the order instead.
:::

## Statuses

| Status | Meaning |
| --- | --- |
| **Draft** | Created, not yet sent. Editable, and can be deleted |
| **Sending** | Send in progress |
| **Sent** | Emailed to the supplier |
| **Send failed** | The last delivery attempt failed |
| **Cancelled** | Cancelled after it was sent |

## Receiving an order

A goods receipt names one purchase order and can be recorded against any order that is not
**Cancelled**, including a **Draft**, which covers an order placed by phone and never emailed. A
cancelled order is not offered in the order field, of a goods receipt or of a received invoice, and
recording a receipt against it is refused.

Receiving more than ordered is allowed. When all the recorded receipts of an order exceed the ordered
quantity of a line by more than your reconciliation tolerance, recording the receipt says so, and the
reconciliation of a received invoice marks that line **to review**.
