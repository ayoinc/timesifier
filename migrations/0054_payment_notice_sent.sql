-- The owners of an organisation that was there before payment opened are
-- told of it once, in the bell and by email (TS-160, decision 94). Additive:
-- one nullable column on `organisations`, added in place, which the release
-- before this one neither reads nor writes. It stays null until the hourly
-- duty tells the owners, and Stripe is given nothing of such an organisation
-- until 30 days after it is set.
ALTER TABLE `organisations` ADD `payment_notice_sent_at` integer;
