# Support tickets

The support module gives every member question a private ticket and message thread. Tickets and messages are created automatically on first use; the API creates the PostgreSQL tables and indexes.

## Member endpoints

All member endpoints require `Authorization: Bearer <user-api-token>` and use POST:

| Endpoint | JSON body | Purpose |
| --- | --- | --- |
| `/api/support/tickets` | `{ "subject": "...", "category": "profile", "message": "..." }` | Create a ticket and its first message |
| `/api/support/tickets/list` | `{}` | List the signed-in member's tickets |
| `/api/support/tickets/detail` | `{ "ticket_id": 21 }` | Read a ticket and its message history |
| `/api/support/tickets/message` | `{ "ticket_id": 21, "message": "..." }` | Reply to a ticket |

Available categories: `account`, `profile`, `payments`, `app_issue`, `other`. Subjects are limited to 120 characters and messages to 2,000 characters. Ticket ownership is checked for every member read and reply.

## Admin endpoints

Admin endpoints require an admin bearer token:

| Method and endpoint | Purpose |
| --- | --- |
| `GET /api/admin/support/tickets?status=all&search=` | Search/filter the support inbox |
| `GET /api/admin/support/tickets/:id` | Read the ticket and mark member messages as seen |
| `POST /api/admin/support/tickets/:id/reply` with `{ "message": "..." }` | Reply to a member and send an in-app/push notification |
| `PATCH /api/admin/support/tickets/:id/status` with `{ "status": "resolved" }` | Update status |

Statuses are `open`, `waiting_user`, `resolved`, and `closed`. Member replies reopen a request as `open`; admin replies change it to `waiting_user`. Members can reply to resolved tickets, but must create a new request after a ticket is closed.

Run the focused service checks with `npm run test:support`.
