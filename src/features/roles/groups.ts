import { ALL_PAGES, MENUS, PAGES, type PageKey } from "@/shared/permissions"
import type { RightsGroup } from "./rights-table"

/** The menus with the pages that fit, in the order of the app's own menu. */
export const groupsOf = (fits: (page: PageKey) => boolean = () => true): RightsGroup[] =>
  MENUS.map((menu) => ({
    menu,
    pages: ALL_PAGES.filter((page) => PAGES[page].menu === menu && fits(page)),
  })).filter((group) => group.pages.length > 0)
