DO $$ BEGIN
	IF EXISTS (SELECT 1 FROM "vaults" GROUP BY "owner_evm" HAVING count(*) > 1) THEN
		RAISE EXCEPTION 'vaults has two rows with the same owner_evm; resolve them by hand before migration 0006';
	END IF;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX "vaults_owner_evm_unique" ON "vaults" USING btree ("owner_evm");
