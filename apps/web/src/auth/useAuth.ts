import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import {
  type AuthUser,
  changePassword,
  fetchMe,
  login,
  logout,
  updatePreferences,
} from '../api/auth';
import { ApiError } from '../api/client';
import { discardClauseEdits, flushClauseEdits } from '../partnerships/clauseHooks';

const ME_KEY = ['me'] as const;

/** Leaves nothing in the tab that the next user could see or save. */
function forgetUser(queryClient: QueryClient) {
  discardClauseEdits();
  queryClient.clear();
}

/** Thrown by {@link useLogout} when logging out would lose edits. */
export class UnsavedEditsError extends Error {}

export function useMe() {
  return useQuery<AuthUser>({ queryKey: ME_KEY, queryFn: fetchMe, retry: false });
}

export function useLogin() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (vars: { email: string; password: string }) => login(vars.email, vars.password),
    onSuccess: (user) => {
      // The same user signing in again after the session expired keeps their edits.
      if (queryClient.getQueryData<AuthUser>(ME_KEY)?.id !== user.id) {
        forgetUser(queryClient);
      }
      queryClient.setQueryData(ME_KEY, user);
    },
  });
}

export function useLogout() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ discardEdits }: { discardEdits: boolean }) => {
      if (!discardEdits && !(await flushClauseEdits())) {
        throw new UnsavedEditsError();
      }
      await logout().catch((error: unknown) => {
        // The session has already ended: there is nothing left to log out of.
        if (!(error instanceof ApiError && error.status === 401)) {
          throw error;
        }
      });
    },
    onSuccess: () => forgetUser(queryClient),
  });
}

export function useChangePassword() {
  return useMutation({
    mutationFn: (vars: { currentPassword: string; newPassword: string }) =>
      changePassword(vars.currentPassword, vars.newPassword),
  });
}

export function useUpdatePreferences() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (vars: { guidedMode: boolean }) => updatePreferences(vars.guidedMode),
    // Optimistic: a settings toggle must flip instantly; roll back on error.
    onMutate: (vars) => {
      const previous = queryClient.getQueryData<AuthUser>(ME_KEY);
      if (previous) {
        queryClient.setQueryData<AuthUser>(ME_KEY, { ...previous, guidedMode: vars.guidedMode });
      }
      return { previous };
    },
    onError: (_error, _vars, context) => {
      if (context?.previous) {
        queryClient.setQueryData(ME_KEY, context.previous);
      }
    },
    onSuccess: (user) => queryClient.setQueryData(ME_KEY, user),
  });
}
