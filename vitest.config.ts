// SPDX-FileCopyrightText: 2026 Kirill Elagin <https://kir.elagin.me/>
// SPDX-License-Identifier: MPL-2.0

import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // The Nix result also contains a source copy; never discover tests there.
    include: ['tests/unit/**/*.test.ts'],
  },
});
