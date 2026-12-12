import React from "react";
import { tr } from "./i18n/index.js";

export function IdentityRow({user, action, name}) {
  return <div className="identity-row">
    <span>{name || user?.display_name || user?.username || tr("Guest")}</span>
    {action}
  </div>;
}
export default IdentityRow;
