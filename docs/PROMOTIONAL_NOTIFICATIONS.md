# Promotional Push Notifications

The separate admin Marketing Promotions screen sends offer, festival, event, or general promotional pushes immediately. Its controller, repository, campaign service, and FCM sender are isolated from the existing Notifications module. The existing Notifications screen and its API/service/repository remain unchanged.

It supports all active accounts, Free users, Premium users, inactive accounts, and a random sample of active accounts.

## Important behavior

- Promotional previews and sends are read-only with respect to the database. The API reads audience/user/token data, but it does not insert notifications, create campaign records, or store recipients/results.
- Promotional pushes do not appear in in-app notification history.
- There is no cron job, scheduled send, campaign history, durable retry, or persistent analytics for these pushes.
- Sends run synchronously in the admin API request. Very large audiences may exceed the hosting provider's request timeout; no background retry is available without persistent queue state.
- The launch response contains temporary aggregate counts: selected users, FCM accepted, failed, and skipped for missing tokens.
- Preview displays the number of accounts with a token in the audience; the final missing-token count is calculated from the actual launch selection.
- FCM acceptance means Firebase accepted the request; it does not confirm that a device displayed the push.
- Inactive means `users.is_active = false`. Deactivation clears FCM tokens in the existing account flow, so inactive users will commonly be skipped for having no token.
- Premium/Free segmentation follows the admin dashboard's existing definition: an associated `subscription_payments` row with status `paid`, `success`, `captured`, or `completed` is Premium; otherwise an active account is Free.

## Admin API

All marketing endpoints require the existing admin bearer token:

- `POST /api/admin/marketing/promotions/preview`
- `POST /api/admin/marketing/promotions/send`
- `POST /api/admin/marketing/promotions/image` (multipart field `image`)

Example request:

```json
{
  "audience": "premium",
  "campaign_type": "festival",
  "promotion": "Diwali Special",
  "title": "{promotion} for {segment}",
  "message": "Hi {first_name}, enjoy {promotion}.",
  "image_url": "https://example.com/diwali.webp"
}
```

The Marketing screen does not require manual title or message writing. If `title` or
`message` is omitted, the API generates both automatically from the promotion name,
campaign type, and audience segment. Optional manual title/message fields remain
supported for API compatibility.

Allowed audiences: `all`, `random`, `free`, `premium`, `inactive`. Random campaigns require `random_count` from 1 to 5,000. Allowed campaign types: `offer`, `festival`, `event`, `general`.

The message must include `{first_name}`. Supported placeholders are `{first_name}`, `{promotion}`, `{segment}`, and `{campaign_type}`. Missing first names use “there”. The sender adds one of several standard call-to-action endings based on user ID.

The preview endpoint returns audience size and sample rendered messages without sending. For random campaigns the preview sample is illustrative; launching selects a new random sample. To launch, send the same fields to the send endpoint with `"confirmed": true`.

The legacy `/api/admin/notifications/send` and `/api/admin/notifications/image` endpoints remain unchanged for existing admin notification behavior.
