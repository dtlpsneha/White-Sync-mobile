/**
 * Where tapping a notification should go.
 *
 * Most alerts in this app are about a quotation and carry its name as `data.id`. Team chat
 * alerts carry `data.teamJobId` instead (and no `id`), and open that job. A Direct message
 * carries `data.directPersonId` (who wrote it) and opens that conversation. The daily
 * Incentive Risk push carries `data.incentiveCustomer` (one customer: their dashboard) or
 * `data.incentiveRisk` (several: the list). Every place that opens a notification -- the
 * system tray tap, the in-app modal, the Notifications list -- asks here, so an alert never
 * lands on an empty quotation screen.
 */

type Target =
    | { pathname: '/team/[id]'; params: { id: string } }
    | { pathname: '/team/direct/[id]'; params: { id: string } }
    | { pathname: '/credit-control/incentive-risk-customer'; params: { customer: string } }
    | { pathname: '/credit-control/incentive-risk' }
    | { pathname: '/quotations/[id]'; params: { id: string } };

export function isTeamAlert(data: unknown): boolean {
    const d = data as { teamJobId?: unknown; directPersonId?: unknown } | null;
    return typeof d?.teamJobId === 'string' || typeof d?.directPersonId === 'string';
}

export function notificationTarget(data: unknown): Target | null {
    const d = (data ?? {}) as {
        teamJobId?: unknown; id?: unknown; directPersonId?: unknown;
        incentiveCustomer?: unknown; incentiveRisk?: unknown;
    };
    if (typeof d.teamJobId === 'string' && d.teamJobId) {
        return { pathname: '/team/[id]', params: { id: d.teamJobId } };
    }
    if (typeof d.directPersonId === 'string' && d.directPersonId) {
        return { pathname: '/team/direct/[id]', params: { id: d.directPersonId } };
    }
    if (typeof d.incentiveCustomer === 'string' && d.incentiveCustomer) {
        return {
            pathname: '/credit-control/incentive-risk-customer',
            params: { customer: d.incentiveCustomer },
        };
    }
    if (d.incentiveRisk) return { pathname: '/credit-control/incentive-risk' };
    if (typeof d.id === 'string' && d.id) {
        return { pathname: '/quotations/[id]', params: { id: d.id } };
    }
    return null;
}
