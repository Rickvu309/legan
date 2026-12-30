create or replace function identity_release_reserved(words text[]) returns void language plpgsql as $$
declare
  held record;
  n integer;
  candidate text;
begin
  for held in select account_id, slug from identity_workspaces where slug = any(words) order by slug for update loop
    n := 2;
    loop
      candidate := rtrim(left(held.slug, 32 - length(n::text)), '-') || n;
      exit when not (candidate = any(words))
        and not exists (select 1 from identity_slugs where slug = candidate and account_id <> held.account_id)
        and not exists (select 1 from identity_workspaces where slug = candidate and account_id <> held.account_id);
      n := n + 1;
    end loop;
    insert into identity_slugs (slug, account_id, created_at) values (candidate, held.account_id, now()) on conflict (slug) do nothing;
    update identity_workspaces set slug = candidate, updated_at = now() where account_id = held.account_id;
  end loop;
  delete from identity_slugs where slug = any(words);
end
$$;

select identity_release_reserved(array[
  '404', 'about', 'abuse', 'account', 'admin', 'agent', 'agents', 'api', 'app', 'apps', 'archive', 'assets',
  'auth', 'automation', 'automations', 'billing', 'blog', 'careers', 'cdn', 'changelog', 'community',
  'contact', 'customers', 'dashboard', 'design', 'dev', 'developers', 'docs', 'document', 'documents',
  'download', 'downloads', 'email', 'enterprise', 'explore', 'export', 'favicon', 'features', 'files',
  'fonts', 'graphql', 'help', 'home', 'hostmaster', 'import', 'inbox', 'index', 'initiative', 'initiatives',
  'install', 'integrations', 'internal', 'invitation', 'invite', 'issue', 'issues', 'jobs', 'join', 'labels',
  'legal', 'legan', 'library', 'login', 'logout', 'mail', 'members', 'new', 'no-reply', 'noreply',
  'notifications', 'oauth', 'onboarding', 'org', 'orgs', 'person', 'postmaster', 'press', 'preview',
  'pricing', 'privacy', 'project', 'projects', 'public', 'register', 'review', 'reviews', 'roadmap',
  'robots', 'root', 'runner', 'search', 'security', 'settings', 'signin', 'signout', 'signup', 'sitemap',
  'sso', 'staff', 'static', 'status', 'support', 'system', 'team', 'teams', 'templates', 'terms', 'trash',
  'user', 'users', 'view', 'views', 'webhooks', 'webmaster', 'welcome', 'workbench', 'workspace',
  'workspaces', 'www'
]);
