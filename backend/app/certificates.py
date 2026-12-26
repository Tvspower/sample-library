import ssl

import certifi


def trusted_certificates() -> ssl.SSLContext:
    """Windows only adds some certificates after a browser has met them, so bring our own too."""
    context = ssl.create_default_context()
    context.load_verify_locations(certifi.where())
    return context
