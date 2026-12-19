import { Pressable } from 'react-native';
import type { LucideIcon } from 'lucide-react-native';
import { Text } from './text';
import { InfoPin } from './info-pin';
import { colors } from '@/src/theme/colors';
import type { KbArticleId } from '@/src/kb/articles-meta';

interface ToggleChipProps {
	active: boolean;
	onPress: () => void;
	disabled?: boolean;
	icon: LucideIcon;
	label: string;
	articleId: KbArticleId;
	testID: string;
}

/** The dashed-when-off, solid-when-on pill that opens an optional form section. */
export function ToggleChip({
	active,
	onPress,
	disabled,
	icon: Icon,
	label,
	articleId,
	testID,
}: ToggleChipProps) {
	return (
		<Pressable
			onPress={onPress}
			disabled={disabled}
			className="flex-row items-center rounded-lg bg-paper-100 px-3 py-2.5"
			style={{
				borderWidth: 1,
				borderColor: active ? colors.accent.DEFAULT : colors.border.dashed,
				borderStyle: active ? 'solid' : 'dashed',
			}}
			testID={testID}
		>
			<Icon size={14} color={active ? colors.accent.DEFAULT : colors.ink.muted} />
			<Text className={`ml-2 font-sans text-sm ${active ? 'text-accent' : 'text-ink-muted'}`}>
				{label}
			</Text>
			<InfoPin articleId={articleId} />
		</Pressable>
	);
}
