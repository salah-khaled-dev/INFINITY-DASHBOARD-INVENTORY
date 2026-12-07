export const BRAND_IDENTITY = {
  brandName: 'INFINITY BRIGHT',
  legalName: 'مؤسسة نوادر الفرسان للتجارة',
  logoPath: '/brand/infinity-bright-logo.png',
  logoWidth: 320,
  logoHeight: 320,
  colors: {
    primaryYellow: '#FBE90A',
    primaryYellowSoft: '#FEFCE8',
    primaryYellowTint: '#FEF9C3',
    accentAmber: '#CA8A04',
    ink: '#0F172A',
    slate: '#1E293B',
    muted: '#64748B',
    border: '#E2E8F0',
    surface: '#F8FAFC',
    paper: '#FFFFFF',
  },
} as const;

export type DocumentCategory = 'daily-closing' | 'inventory-report';

export interface DocumentCategoryMeta {
  id: DocumentCategory;
  titleAr: string;
  subtitleAr: string;
  codePrefix: string;
  requiresNumber: boolean;
}

export const DOCUMENT_REGISTRY: Record<DocumentCategory, DocumentCategoryMeta> = {
  'daily-closing': {
    id: 'daily-closing',
    titleAr: 'الإغلاق اليومي للمبيعات',
    subtitleAr: 'نموذج يدوي مستقل لفواتير اليوم وطرق الدفع، غير مرتبط بالمخزون',
    codePrefix: 'DC',
    requiresNumber: false,
  },
  'inventory-report': {
    id: 'inventory-report',
    titleAr: 'تقرير حركة المخزون',
    subtitleAr: 'الرصيد الافتتاحي والوارد والخارج والهالك والرصيد الختامي لكل صنف',
    codePrefix: 'INV-RPT',
    requiresNumber: false,
  },
};
