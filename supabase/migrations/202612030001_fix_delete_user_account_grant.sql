-- Restore EXECUTE on delete_user_account() for authenticated users so the
-- delete-account Edge Function (which calls authClient.rpc('delete_user_account')
-- with the caller's JWT) succeeds. The function itself is strictly scoped to auth.uid().
grant execute on function public.delete_user_account() to authenticated, service_role;
notify pgrst, 'reload schema';
