-- ════════════════════════════════════════════════════════════════════
-- AVORA AI · 0010 · Modo manual de publicación
-- Instagram en pausa: el equipo descarga lo aprobado, lo publica a mano
-- y lo marca como publicado. La integración con Instagram sigue intacta
-- y se puede volver a activar cambiando automations.publish_mode a 'auto'.
-- ════════════════════════════════════════════════════════════════════

-- 1. Marcar como publicado a mano (desde Aprobado o Programado)
insert into public.workflow_transitions (from_status, to_status, actor, action) values
  ('approved',  'published', 'team',   'mark_published_manual'),
  ('scheduled', 'published', 'team',   'mark_published_manual'),
  -- Lo que falló al publicar en Instagram vuelve a "Aprobado" (sin perder la aprobación)
  ('error',     'approved',  'server', 'restore_approved')
on conflict (from_status, to_status) do nothing;

-- 2. Al marcarlo publicado desde el panel se guarda la fecha de publicación
create or replace function public.content_items_enforce_workflow()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_server   boolean := public.is_server_context();
  v_role     public.app_role := public.current_app_role();
  v_rule     public.workflow_transitions%rowtype;
  v_content_changed boolean;
begin
  new.updated_at := now();
  new.updated_by := coalesce(auth.uid(), new.updated_by);

  if v_server then
    if new.status is distinct from old.status then
      select * into v_rule from public.workflow_transitions
        where from_status = old.status and to_status = new.status;
      -- El servidor publica solo pasando por "publicando"; marcar a mano es del equipo
      if not found or v_rule.action = 'mark_published_manual' then
        raise exception 'Transición no permitida: % → %', old.status, new.status using errcode = '23514';
      end if;
    end if;
    return new;
  end if;

  if v_role is null then
    raise exception 'Sin acceso al panel' using errcode = '42501';
  end if;

  new.origin := old.origin;
  new.created_by := old.created_by;
  new.created_at := old.created_at;
  new.published_at := old.published_at;
  new.instagram_media_id := old.instagram_media_id;
  new.error_message := old.error_message;
  new.approved_by := old.approved_by;
  new.approved_at := old.approved_at;

  if old.status in ('generating', 'publishing', 'published') then
    raise exception 'El contenido en estado "%" no puede modificarse desde el panel', old.status
      using errcode = '42501';
  end if;

  v_content_changed :=
       new.title is distinct from old.title
    or new.caption is distinct from old.caption
    or new.hashtags is distinct from old.hashtags
    or new.format is distinct from old.format
    or new.destination is distinct from old.destination
    or new.includes_price is distinct from old.includes_price
    or new.price_source_url is distinct from old.price_source_url;

  if v_content_changed and old.status in ('approved', 'scheduled') and new.status = old.status then
    new.status := 'pending_approval';
    perform set_config('avora.reapproval_cause', 'edit', true);
  end if;

  if new.status is distinct from old.status then
    select * into v_rule from public.workflow_transitions
      where from_status = old.status and to_status = new.status;
    if not found or v_rule.actor = 'server' or (v_rule.actor = 'admin' and v_role <> 'admin') then
      raise exception 'Transición no permitida para tu rol: % → %', old.status, new.status
        using errcode = '42501';
    end if;

    case new.status
      when 'approved' then
        if old.status = 'pending_approval' then
          new.approved_by := auth.uid();
          new.approved_at := now();
        end if;
        new.rejection_reason := null;
      when 'scheduled' then
        if new.scheduled_at is null or new.scheduled_at <= now() then
          raise exception 'Para programar hace falta una fecha futura' using errcode = '23514';
        end if;
      when 'published' then
        -- Publicado a mano: no se modifica el contenido en el mismo paso
        if v_content_changed then
          raise exception 'No se puede editar y marcar como publicado a la vez' using errcode = '23514';
        end if;
        new.published_at := now();
        new.error_message := null;
      when 'rejected' then
        null;
      else
        null;
    end case;

    if new.status in ('draft', 'pending_approval', 'rejected') then
      new.approved_by := null;
      new.approved_at := null;
    end if;
    if new.status in ('draft', 'pending_approval') then
      new.rejection_reason := null;
      new.error_message := null;
    end if;
  elsif new.status = 'scheduled' and new.scheduled_at is distinct from old.scheduled_at then
    if new.scheduled_at is null or new.scheduled_at <= now() then
      raise exception 'La nueva fecha debe ser futura' using errcode = '23514';
    end if;
  end if;

  return new;
end;
$$;

-- 3. En modo manual, la publicación automática queda siempre apagada
create or replace function public.app_settings_manual_mode()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.key = 'automations' and coalesce(new.value ->> 'publish_mode', 'auto') = 'manual' then
    new.value := jsonb_set(new.value, '{auto_publish_enabled}', 'false'::jsonb);
  end if;
  return new;
end;
$$;

-- "app_settings_a…" corre antes que "app_settings_guard" (orden alfabético)
drop trigger if exists app_settings_a_manual_mode on public.app_settings;
create trigger app_settings_a_manual_mode before update on public.app_settings
  for each row execute function public.app_settings_manual_mode();

revoke execute on function public.app_settings_manual_mode() from public, anon, authenticated;

-- 4. Activar el modo manual (Instagram bloqueó el acceso a la API)
update public.app_settings
  set value = value || jsonb_build_object('publish_mode', 'manual', 'auto_publish_enabled', false)
  where key = 'automations';

-- 5. Lo aprobado que falló por el bloqueo de Instagram vuelve a "Aprobado"
update public.content_items
  set status = 'approved', error_message = null
  where status = 'error'
    and approved_at is not null
    and error_message ilike 'Instagram:%';
