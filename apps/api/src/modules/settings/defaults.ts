import { defaultKnowledgeSources, defaultKnowledgeStreams, type BusinessSettings, type Meta } from '@campaign/shared';

export const defaultBusinessSettings: BusinessSettings = {
  INVITE_TTL_HOURS: 12,
  DEFAULT_ACCEPT_RATE: 0.4,
  REMINDER_BEFORE_DUE_HOURS: 24,
  MAX_REVISIONS: 2,
  REVIEW_SLA_HOURS: 48,
  METRIC_CHECKPOINTS_HOURS: [0, 24, 72, 168],
  HOLD_DAYS: 3,
  NEW_CREATOR_MAX_ACTIVE: 2,
  TRUSTED_MIN_APPROVED: 3,
  ANOMALY_VIEW_MULTIPLIER: 5,
  PLATFORM_FEE_RATE: 0,
  TAX_WITHHOLDING_ENABLED: false,
  VIDEO_IDEA_CREDITS: 10,
  VIDEO_REVISION_CREDITS: 5,
};

export const defaultMeta: Meta = {
  industries: [
    { id: 'fnb', label: 'Ẩm thực và đồ uống' },
    { id: 'retail', label: 'Bán lẻ, cửa hàng' },
    { id: 'fashion', label: 'Thời trang' },
    { id: 'beauty', label: 'Làm đẹp, spa' },
    { id: 'health', label: 'Sức khoẻ, thể thao' },
    { id: 'education', label: 'Giáo dục, đào tạo' },
    { id: 'home', label: 'Nhà cửa, xây dựng, bất động sản' },
    { id: 'travel', label: 'Du lịch, lưu trú' },
    { id: 'services', label: 'Dịch vụ, tư vấn' },
    { id: 'creative', label: 'Sáng tạo, giải trí' },
    { id: 'other', label: 'Ngành khác' },
  ],
  channels: [
    { id: 'tiktok', label: 'TikTok', domains: ['tiktok.com'] },
    { id: 'instagram', label: 'Instagram', domains: ['instagram.com'] },
    { id: 'facebook', label: 'Facebook', domains: ['facebook.com', 'fb.watch'] },
  ],
  researchBlockedDomains: [],
  contentTypes: [
    { id: 'short_video', label: 'Video ngắn' },
    { id: 'photo_post', label: 'Bài ảnh' },
    { id: 'story', label: 'Tin' },
  ],
  areas: [
    { id: 'hcm', label: 'TP. Hồ Chí Minh' },
    { id: 'hanoi', label: 'Hà Nội' },
    { id: 'danang', label: 'Đà Nẵng' },
  ],
  templates: [
    { id: 'opening', label: 'Khai trương', brief: 'Giới thiệu địa điểm, giờ mở cửa và trải nghiệm của bạn tại đó.' },
    { id: 'new_dish', label: 'Món mới', brief: 'Cho người xem biết tên món và chia sẻ cảm nhận thật của bạn sau khi thử.' },
    { id: 'promotion', label: 'Khuyến mãi', brief: 'Nêu ưu đãi, thời gian áp dụng và điều kiện đã được thương hiệu xác nhận.' },
    { id: 'custom', label: 'Tự tạo', brief: 'Chia sẻ trải nghiệm thật và các thông tin có thể kiểm chứng.' },
  ],
  adLabels: ['#quangcao', 'Nội dung quảng cáo'],
  knowledgeStreams: defaultKnowledgeStreams,
  knowledgeSources: defaultKnowledgeSources,
};

export const settingKeys = {
  meta: 'META',
  business: Object.keys(defaultBusinessSettings) as (keyof BusinessSettings)[],
};
