# Profile suggestion notifications

The dashboard sends an FCM push for a randomly selected suggested profile on the
first page of the regular, unfiltered profile feed. Delivery is limited to one
attempt per user per database day. Search results and later pages do not trigger
these pushes.

The push uses the existing FCM sender and carries `type=new_profile` and the
selected `profile_id`. The Android app opens that profile when the notification
is tapped. The general Notifications module and in-app notification history are
not changed. No push is sent for profile views; the existing premium-only viewer
identity masking remains in effect.

The daily limit is stored in `profile_suggestion_notification_limits`, which is
created automatically when the first eligible notification is sent. Users
without a registered FCM token are skipped.
