import type { EntityWithBalance } from '@/src/types';
import { useStore } from '@/src/store';
import { getReservationNet } from '@/src/db/transactions';
import { useReservationNet } from '@/src/hooks/use-reservation-net';
import { InfoPin } from './info-pin';
import { ReservationForm } from './reservation-form';
interface ReservationModalProps {
	visible: boolean;
	account: EntityWithBalance | null;
	saving: EntityWithBalance | null;
	onClose: () => void;
}
export function ReservationModal(props: ReservationModalProps) {
	const reserve = useStore((s) => s.reserveToSaving);
	const { visible, account, saving } = props;
	const currentNetMinor = useReservationNet(
		visible ? account?.id : undefined,
		visible ? saving?.id : undefined,
		getReservationNet
	);
	return (
		<ReservationForm
			{...props}
			currentNetMinor={currentNetMinor}
			help={<InfoPin articleId="reservations" />}
			onSubmit={(n) =>
				account && saving ? reserve(account.id, saving.id, n) : Promise.resolve()
			}
		/>
	);
}
