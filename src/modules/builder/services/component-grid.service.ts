import { BadRequestException, Injectable } from '@nestjs/common';
import type {
  ComponentGridDto,
  GridPlacementDto,
} from '@/modules/builder/dto/component.dto';

export type NormalizedGrid = {
  desktop: GridPlacementDto;
  tablet: GridPlacementDto;
  mobile: GridPlacementDto;
};

type GridItem = { id: string; grid: NormalizedGrid };

@Injectable()
export class ComponentGridService {
  normalize(grid: ComponentGridDto): NormalizedGrid {
    const desktop = { ...grid.desktop, hidden: grid.desktop.hidden ?? false };
    const tablet = grid.tablet
      ? { ...grid.tablet, hidden: grid.tablet.hidden ?? false }
      : { ...desktop };
    const mobile = grid.mobile
      ? { ...grid.mobile, hidden: grid.mobile.hidden ?? false }
      : { ...desktop, x: 0, width: 12 };
    const result = { desktop, tablet, mobile };
    for (const [breakpoint, placement] of Object.entries(result)) {
      if (placement.x + placement.width > 12)
        this.invalid(
          'COMPONENT_GRID_OUT_OF_BOUNDS',
          `${breakpoint} placement exceeds the 12-column grid.`,
        );
    }
    return result;
  }

  validate(items: GridItem[]) {
    for (const breakpoint of ['desktop', 'tablet', 'mobile'] as const) {
      for (let left = 0; left < items.length; left += 1) {
        const a = items[left];
        const ap = a.grid[breakpoint];
        if (ap.hidden) continue;
        for (let right = left + 1; right < items.length; right += 1) {
          const b = items[right];
          const bp = b.grid[breakpoint];
          if (bp.hidden) continue;
          if (this.overlaps(ap, bp))
            this.invalid(
              'COMPONENT_GRID_OVERLAP',
              `${a.id} and ${b.id} overlap at ${breakpoint}.`,
            );
        }
      }
    }
  }

  private overlaps(a: GridPlacementDto, b: GridPlacementDto) {
    return !(
      a.x + a.width <= b.x ||
      b.x + b.width <= a.x ||
      a.y + a.height <= b.y ||
      b.y + b.height <= a.y
    );
  }

  private invalid(code: string, message: string): never {
    throw new BadRequestException({ code, message });
  }
}
