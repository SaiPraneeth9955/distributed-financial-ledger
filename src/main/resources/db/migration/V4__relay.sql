CREATE INDEX relay_order ON outbox_events(created,id) WHERE published IS NULL AND NOT dead;
CREATE INDEX relay_predecessor ON outbox_events(tenant,aggregate,version) WHERE published IS NULL;
CREATE INDEX payment_cursor ON payment_intents(tenant,created DESC,id DESC);
CREATE INDEX journal_capture ON journal_transactions(tenant,id DESC) WHERE action='CAPTURE';
CREATE INDEX audit_subject ON audit_records(tenant,subject,id);
