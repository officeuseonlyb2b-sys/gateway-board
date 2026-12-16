import { Edit3, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Modules opt into safe edit and preview callbacks; actual bulk delete stays disabled by default. */
export function BulkActionsToolbar({
	count,
	onClear,
	onEdit,
	onDelete,
	editDisabled = false,
	editDisabledReason = "Pending trusted bulk-update backend",
	deleteDisabled = false,
	deleteDisabledReason = "Bulk delete has not passed dependency and backend verification",
}: {
	count: number;
	onClear: () => void;
	onEdit?: () => void;
	editDisabled?: boolean;
	editDisabledReason?: string;
	onDelete?: () => void;
	deleteDisabled?: boolean;
	deleteDisabledReason?: string;
}) {
	if (!count) return null;

	return (
		<div className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm">
			<b>Selected: {count} records</b>
			<Button
				size="sm"
				variant="outline"
				disabled={!onEdit || editDisabled}
				title={editDisabled ? editDisabledReason : undefined}
				onClick={onEdit}
			>
				<Edit3 className="mr-1 h-3.5 w-3.5" />Edit Selected
			</Button>
			<Button
				size="sm"
				variant="outline"
				disabled={!onDelete || deleteDisabled}
				title={deleteDisabled ? deleteDisabledReason : undefined}
				onClick={onDelete}
			>
				<Trash2 className="mr-1 h-3.5 w-3.5" />Delete Selected
			</Button>
			<Button size="sm" variant="ghost" onClick={onClear}>
				<X className="mr-1 h-3.5 w-3.5" />Clear Selection
			</Button>
		</div>
	);
}
