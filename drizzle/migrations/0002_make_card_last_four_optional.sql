ALTER TABLE public.credit_cards ALTER COLUMN last_four_digits DROP NOT NULL;

ALTER TABLE public.credit_cards DROP CONSTRAINT credit_cards_last_four_check;

ALTER TABLE public.credit_cards ADD CONSTRAINT credit_cards_last_four_check CHECK (last_four_digits IS NULL OR last_four_digits ~ '^[0-9]{4}$');