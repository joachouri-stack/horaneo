-- Plafond quotidien des campagnes : nombre d'e-mails de campagne partis depuis une date sur toute
-- la plateforme, lisible depuis l'espace d'une gérante sans exposer les lignes des autres clients.
CREATE OR REPLACE FUNCTION app_campaign_emails_since(p_since timestamptz) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT count(*)::int FROM campaign_recipients WHERE sent_at >= p_since
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app_campaign_emails_since(timestamptz) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_campaign_emails_since(timestamptz) TO app_tenant, app_platform;
