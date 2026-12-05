-- Hand-written: decisions stays append-only, except that a row whose HCS write failed may get its sequence once.
CREATE OR REPLACE FUNCTION "decisions_append_only"() RETURNS trigger AS $$
BEGIN
	IF TG_OP = 'UPDATE' THEN
		IF OLD.hcs_sequence IS NULL AND NEW.hcs_sequence IS NOT NULL
			AND (to_jsonb(NEW) - 'hcs_sequence') = (to_jsonb(OLD) - 'hcs_sequence') THEN
			RETURN NEW;
		END IF;
	END IF;
	RAISE EXCEPTION 'decisions is append-only: % is not allowed', TG_OP;
END;
$$ LANGUAGE plpgsql;
