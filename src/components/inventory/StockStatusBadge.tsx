import type { StockStatus } from '@/services/inventory.service';

interface StockStatusBadgeProps {
  status: StockStatus;
  archived?: boolean;
}

export function StockStatusBadge({ status, archived = false }: StockStatusBadgeProps) {
  if (archived) {
    return (
      <span className="inline-block whitespace-nowrap border border-border-erp bg-canvas px-2 py-0.5 text-[11px] font-medium text-ink/60">
        Archived
      </span>
    );
  }

  switch (status) {
    case 'IN_STOCK':
      return (
        <span className="inline-block whitespace-nowrap border border-status-in/40 bg-status-in/5 px-2 py-0.5 text-[11px] font-medium text-status-in">
          In Stock
        </span>
      );
    case 'LOW_STOCK':
      return (
        <span className="inline-block whitespace-nowrap border border-status-low/40 bg-status-low/5 px-2 py-0.5 text-[11px] font-medium text-status-low">
          Low Stock
        </span>
      );
    case 'OUT_OF_STOCK':
      return (
        <span className="inline-block whitespace-nowrap border border-status-out/40 bg-status-out/5 px-2 py-0.5 text-[11px] font-medium text-status-out">
          Out of Stock
        </span>
      );
  }
}
