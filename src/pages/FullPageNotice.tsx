import { Compass } from "lucide-react";
import { Link } from "react-router-dom";

export function FullPageNotice({ title, message }: { title: string; message: string }) {
  return (
    <div className="page full-notice">
      <div className="empty-state">
        <div className="empty-state__icon">
          <Compass size={28} />
        </div>
        <h3>{title}</h3>
        <p>{message}</p>
        <Link to="/" className="button button--primary">
          Back to home
        </Link>
      </div>
    </div>
  );
}
