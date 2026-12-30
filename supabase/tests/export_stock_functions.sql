-- Read-only. Exports the live structure of schema public (function bodies, columns, constraints, triggers; no data)
-- as one JSON value, so that a migration can be tested locally against what is really installed.
-- Needed because later migrations patch functions in place and dev_schema.sql is older than they are.
select jsonb_build_object(
  'exported_at', now(),
  'functions', (
    select jsonb_object_agg(p.oid::regprocedure::text, pg_get_functiondef(p.oid))
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
       and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')),
  'columns', (
    select jsonb_agg(jsonb_build_object(
             't', c.relname, 'c', a.attname, 'type', format_type(a.atttypid, a.atttypmod), 'notnull', a.attnotnull,
             'identity', a.attidentity, 'generated', a.attgenerated, 'default', pg_get_expr(d.adbin, d.adrelid))
             order by c.relname, a.attnum)
      from pg_class c
      join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
      left join pg_attrdef d on d.adrelid = c.oid and d.adnum = a.attnum
     where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'),
  'constraints', (
    select jsonb_agg(jsonb_build_object('t', conrelid::regclass::text, 'name', conname, 'type', contype, 'def', pg_get_constraintdef(oid)))
      from pg_constraint where connamespace = 'public'::regnamespace and conrelid <> 0),
  'triggers', (
    select jsonb_agg(pg_get_triggerdef(t.oid))
      from pg_trigger t join pg_class c on c.oid = t.tgrelid
     where c.relnamespace = 'public'::regnamespace and not t.tgisinternal)
) as live;
