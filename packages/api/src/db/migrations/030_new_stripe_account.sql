-- The network moved to a new Stripe account (Dec 2026). Customer and saved-card
-- ids from the old account don't exist in the new one and make checkout fail,
-- so forget them; each is created again the next time it's needed.
UPDATE users SET stripe_customer_id = NULL, default_payment_method_id = NULL
 WHERE stripe_customer_id IS NOT NULL OR default_payment_method_id IS NOT NULL;
UPDATE advertisers SET stripe_customer_id = NULL WHERE stripe_customer_id IS NOT NULL;
