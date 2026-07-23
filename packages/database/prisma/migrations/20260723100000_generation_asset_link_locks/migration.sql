SET ROLE aivoya_owner;

CREATE OR REPLACE FUNCTION app_private.lock_generation_asset_links(
  p_product_id uuid,
  p_folder_id uuid
)
RETURNS TABLE ("productStatus" text, "folderStatus" text)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  trusted_tenant_id uuid := app_private.current_tenant_id();
  locked_product_status text;
  locked_folder_status text;
BEGIN
  IF trusted_tenant_id IS NOT NULL THEN
    SELECT product.status::text
      INTO locked_product_status
      FROM public.products AS product
      WHERE product.tenant_id = trusted_tenant_id
        AND product.id = p_product_id
      FOR UPDATE;

    IF p_folder_id IS NOT NULL THEN
      SELECT folder.status::text
        INTO locked_folder_status
        FROM public.asset_folders AS folder
        WHERE folder.tenant_id = trusted_tenant_id
          AND folder.id = p_folder_id
        FOR UPDATE;
    END IF;
  END IF;

  RETURN QUERY SELECT locked_product_status, locked_folder_status;
END;
$$;

REVOKE ALL ON FUNCTION app_private.lock_generation_asset_links(uuid, uuid)
  FROM PUBLIC, aivoya_app, aivoya_worker;
GRANT EXECUTE ON FUNCTION app_private.lock_generation_asset_links(uuid, uuid)
  TO aivoya_worker;

RESET ROLE;
