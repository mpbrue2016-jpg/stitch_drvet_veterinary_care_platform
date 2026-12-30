-- Migration 19: Endurecimento de segurança e performance a partir do Supabase Database Advisor.
-- 1. Revoga execução anônima (public/anon) de funções SECURITY DEFINER autenticadas ou de trigger.
-- 2. Otimiza políticas RLS em push_subscriptions e notifications com (select auth.uid()).
-- 3. Remove índice duplicado em public.appointments.

-- ============================================================================
-- 1. REVOGAR EXECUTE DE PUBLIC/ANON EM FUNÇÕES SECURITY DEFINER NÃO-PÚBLICAS
-- ============================================================================

revoke execute on function public.admin_list_users() from public, anon;
grant execute on function public.admin_list_users() to authenticated;

revoke execute on function public.admin_update_user_role(uuid, public.user_role) from public, anon;
grant execute on function public.admin_update_user_role(uuid, public.user_role) to authenticated;

revoke execute on function public.create_teleconsultation_payment(uuid, public.payment_method, text) from public, anon;
grant execute on function public.create_teleconsultation_payment(uuid, public.payment_method, text) to authenticated;

revoke execute on function public.enqueue_appointment_reminders() from public, anon;
grant execute on function public.enqueue_appointment_reminders() to authenticated;

revoke execute on function public.mark_all_notifications_read() from public, anon;
grant execute on function public.mark_all_notifications_read() to authenticated;

revoke execute on function public.open_teleconsultation_session(uuid) from public, anon;
grant execute on function public.open_teleconsultation_session(uuid) to authenticated;

revoke execute on function public.subscribe_pet_to_plan(uuid, uuid, public.payment_method) from public, anon;
grant execute on function public.subscribe_pet_to_plan(uuid, uuid, public.payment_method) to authenticated;

-- Trigger function não deve ser executável diretamente por anon nem por authenticated via RPC.
revoke execute on function public.notify_on_appointment_change() from public, anon, authenticated;

-- ============================================================================
-- 2. OTIMIZAÇÃO AUTH RLS INITPLAN EM PUSH_SUBSCRIPTIONS E NOTIFICATIONS
-- ============================================================================

drop policy if exists "push_subscriptions_select_own_or_admin" on public.push_subscriptions;
create policy "push_subscriptions_select_own_or_admin"
  on public.push_subscriptions for select to authenticated
  using ((select auth.uid()) = user_id or public.is_admin());

drop policy if exists "push_subscriptions_insert_own" on public.push_subscriptions;
create policy "push_subscriptions_insert_own"
  on public.push_subscriptions for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "push_subscriptions_update_own" on public.push_subscriptions;
create policy "push_subscriptions_update_own"
  on public.push_subscriptions for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "push_subscriptions_delete_own" on public.push_subscriptions;
create policy "push_subscriptions_delete_own"
  on public.push_subscriptions for delete to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "notifications_select_own" on public.notifications;
create policy "notifications_select_own"
  on public.notifications for select to authenticated
  using ((select auth.uid()) = recipient_id);

drop policy if exists "notifications_insert_own_test" on public.notifications;
create policy "notifications_insert_own_test"
  on public.notifications for insert to authenticated
  with check ((select auth.uid()) = recipient_id and kind = 'system_test');

drop policy if exists "notifications_update_own" on public.notifications;
create policy "notifications_update_own"
  on public.notifications for update to authenticated
  using ((select auth.uid()) = recipient_id)
  with check ((select auth.uid()) = recipient_id);

-- ============================================================================
-- 3. REMOVER ÍNDICE DUPLICADO EM APPOINTMENTS
-- ============================================================================

drop index if exists public.idx_appointments_vet_starts_at;

notify pgrst, 'reload schema';
