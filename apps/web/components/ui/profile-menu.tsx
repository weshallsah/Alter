"use client";

import type { ReactNode } from "react";

/*
 * Profile header – the signed-in user block of AffectUI's Profile Menu (MIT, affectui.com/components/profile-menu),
 * cut down to the header and restyled to Alter's tokens. It sits at the top of the account dropdown.
 */

export type ProfileHeaderProps = {
  /** The round picture, e.g. <Avatar /> */
  avatar: ReactNode;
  name: ReactNode;
  /** A quiet line under the name */
  detail?: ReactNode;
  /** Sits beside the name, e.g. a copy button */
  action?: ReactNode;
  /** A row under the header, e.g. a balance */
  children?: ReactNode;
};

export function ProfileHeader({ avatar, name, detail, action, children }: ProfileHeaderProps) {
  return (
    <>
      <style href="ui-profile-menu" precedence="default">
        {css}
      </style>
      <header className="ui-pm__user">
        <span className="ui-pm__avatar">{avatar}</span>
        <span className="ui-pm__who">
          <span className="ui-pm__name">
            {name}
            {action}
          </span>
          {detail ? <span className="ui-pm__email">{detail}</span> : null}
        </span>
      </header>
      {children ? <div className="ui-pm__extra">{children}</div> : null}
    </>
  );
}

const css = /* css */ `
.ui-pm__user {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 10px 12px;
}
.ui-pm__avatar { flex: none; display: inline-flex; }
.ui-pm__who { display: grid; min-width: 0; }
.ui-pm__name {
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
  font-size: 15px;
  font-weight: 500;
  line-height: 22px;
  color: var(--ink);
}
.ui-pm__email {
  overflow: hidden;
  font-size: 13px;
  line-height: 18px;
  color: var(--sub);
  white-space: nowrap;
  text-overflow: ellipsis;
}
.ui-pm__extra {
  margin: 0 4px 6px;
  padding: 12px 12px;
  border-radius: 14px;
  background: var(--tile);
}
`;
