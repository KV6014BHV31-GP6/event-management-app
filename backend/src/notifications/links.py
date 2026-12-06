"""Build navigation from the configured frontend origin and persisted booking owners."""
import os
from urllib.parse import urlencode, urlsplit


def booking_url(context, *, same_origin=False):
    if not context.booking_access:
        return None
    query = {'view': 'operations', 'event': context.event_public_id}
    if context.booking_access == 'member':
        query['registration'] = context.registration_id
    else:
        query['booking'] = '1'
    path = f'/?{urlencode(query)}'
    if same_origin:
        return path
    origin = os.getenv('NU_NOTIFICATION_FRONTEND_ORIGIN', '')
    if not origin or any(ch.isspace() or ch == '\\' for ch in origin):
        return None
    try:
        parts = urlsplit(origin)
        host = parts.hostname
        _ = parts.port  # Validate port syntax before constructing the URL.
    except ValueError:
        return None
    if (not host or parts.username is not None or parts.password is not None
            or parts.path not in ('', '/') or parts.query or parts.fragment):
        return None
    if parts.scheme != 'https' and not (parts.scheme == 'http' and host in {'127.0.0.1', 'localhost', '::1'}):
        return None
    return f'{parts.scheme}://{parts.netloc}{path}'
