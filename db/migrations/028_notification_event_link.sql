-- 028 — The in-application notice linked to a notification event may be deleted (user clean-up, beta reset) without
-- deleting the event's delivery history: the link becomes NULL instead of blocking the deletion (DEC-107).
ALTER TABLE notification_events DROP FOREIGN KEY fk_ne_notification;
ALTER TABLE notification_events ADD CONSTRAINT fk_ne_notification FOREIGN KEY (notification_id) REFERENCES notifications(id) ON DELETE SET NULL;
