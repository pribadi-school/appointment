/**
 * Desktop shows the phone layout too: every page except the staff/TV screens and the teacher page
 * (admin, teacher, live board, Now screen) sits in a phone-width column, and the
 * sm:/md:/lg: breakpoints are switched off there (see index.css "phone mode").
 */
import { useLayoutEffect } from 'react';
import { useLocation } from 'react-router';

const WIDE = /^\/(admin|board|now|livedummy|teacher)(\/|$)/;

/** True while the current page is shown in the phone-width column. */
export function isPhoneMode() {
  return document.documentElement.classList.contains('phone-mode');
}

export function PhoneFrame() {
  const { pathname } = useLocation();
  const phone = !WIDE.test(pathname);
  useLayoutEffect(() => {
    document.documentElement.classList.toggle('phone-mode', phone);
  }, [phone]);
  return null;
}
