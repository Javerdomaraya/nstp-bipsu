import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { PendingStudentRegistration } from '../../../data/nstpData';
import { usePendingRegistrations } from '../../../hooks';
import { apiDel } from '../../../services/apiClient';
import { createRegistrationApprovalClient, getRegistrationApprovalErrorMessage } from '../services/registrationApproval';

export function useRegistrationApprovals(logAudit: (action: string, detail: string) => void, onApproved: () => void) {
  const registrationApprovalClientRef = useRef(createRegistrationApprovalClient());
  const [pendingRegistrations, setPendingRegistrations] = useState<PendingStudentRegistration[]>([]);
  const [approvingRegistrationIds, setApprovingRegistrationIds] = useState<string[]>([]);
  const [registrationApprovalErrors, setRegistrationApprovalErrors] = useState<Record<string, string>>({});
  const { data: serverPendingRegistrations, isLoading: pendingRegistrationsLoading, isError: pendingRegistrationsFailed, refetch: refetchRegistrations } = usePendingRegistrations();
  const queryClient = useQueryClient();
  useEffect(() => {
    if (serverPendingRegistrations) setPendingRegistrations(serverPendingRegistrations);
  }, [serverPendingRegistrations]);

  const approveRegistration = async (registration: PendingStudentRegistration) => {
    if (approvingRegistrationIds.includes(registration.id)) return;
    setApprovingRegistrationIds((current) => [...current, registration.id]);
    setRegistrationApprovalErrors((current) => {
      const next = { ...current };
      delete next[registration.id];
      return next;
    });

    try {
      await registrationApprovalClientRef.current.approve(registration.id);
      setPendingRegistrations((current) => current.filter((item) => item.id !== registration.id));
      logAudit('Approved registration', `${registration.name} (${registration.studentId || registration.email})`);
      toast.success(`${registration.name}'s registration was approved.`);

      try {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['accounts'] }),
          queryClient.invalidateQueries({ queryKey: ['students'] }),
          queryClient.invalidateQueries({ queryKey: ['pending-registrations'] }),
        ]);
        onApproved();
      } catch {
        toast.warning('Approval succeeded, but the updated roster could not be refreshed. Reload the page to retrieve the confirmed server data.');
      }
    } catch (error) {
      const message = getRegistrationApprovalErrorMessage(error);
      setRegistrationApprovalErrors((current) => ({ ...current, [registration.id]: message }));
      toast.error(message);
    } finally {
      setApprovingRegistrationIds((current) => current.filter((id) => id !== registration.id));
    }
  };

  const rejectRegistration = async (registrationId: string, reason?: string) => {
    const registration = pendingRegistrations.find((item) => item.id === registrationId);
    try {
      await apiDel(`/nstp/admin/pending-registrations/${encodeURIComponent(registrationId)}`);
      setPendingRegistrations(current => current.filter(item => item.id !== registrationId));
      if (registration) {
        logAudit('Rejected registration', `${registration.name} (${registration.email})${reason ? ` - Reason: ${reason}` : ''}`);
      }
      toast.success('Registration request rejected.');
      try {
        await queryClient.invalidateQueries({ queryKey: ['pending-registrations'] });
      } catch {
        // silent fallback
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to reject registration on server.');
    }
  };

  return { pendingRegistrations, pendingRegistrationsLoading, pendingRegistrationsFailed, refetchRegistrations, approvingRegistrationIds, registrationApprovalErrors, approveRegistration, rejectRegistration };
}
