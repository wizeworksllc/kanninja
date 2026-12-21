'use client';

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useApi } from '@/hooks/use-api';
import { useToast } from '@/providers/ToastProvider';
import { getToastErrorMessage } from '@/lib/toast-errors';

export interface OAuthGrant {
  id: string;
  client_name: string;
  permissions: string[];
  authorized_at: string;
  last_used_at: string | null;
}

export function useOAuthGrants() {
  const api = useApi();
  return useQuery({
    queryKey: ['oauth-grants'],
    queryFn: () =>
      api.get<{ data: OAuthGrant[] }>('/api/v1/oauth/grants').then((r) => r.data),
  });
}

export function useRevokeOAuthGrant() {
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();

  return useMutation({
    mutationFn: (id: string) =>
      api.delete(`/api/v1/oauth/grants/${encodeURIComponent(id)}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['oauth-grants'] });
      toast.success('Agent disconnected.');
    },
    onError: (err) => toast.error(getToastErrorMessage(err)),
  });
}
