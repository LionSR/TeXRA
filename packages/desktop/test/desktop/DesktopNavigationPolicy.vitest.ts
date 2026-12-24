import { describe, expect, it } from 'vitest';

import { opensInBrowser } from '@desktop/main/desktopNavigationPolicy';

describe('desktop navigation policy', () => {
  it('opens web addresses and no other scheme', () => {
    expect(opensInBrowser('https://arxiv.org/abs/2401.00001')).toBe(true);
    expect(opensInBrowser('http://example.org/')).toBe(true);
    for (const url of ['file:///etc/passwd', 'javascript:1', 'texra:x', 'x'])
      expect(opensInBrowser(url), url).toBe(false);
  });

  it('does not open Supabase project hosts', () => {
    expect(opensInBrowser('https://abc.supabase.co/auth/v1')).toBe(false);
    expect(opensInBrowser('https://supabase.co./')).toBe(false);
    expect(opensInBrowser('https://notsupabase.co/')).toBe(true);
  });
});
