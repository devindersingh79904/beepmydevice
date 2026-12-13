"""What a phone says about itself when it registers, as a typed value (QUAL-012).

Built by the route from the validated request body, so the services read
attributes mypy checks instead of string keys of a dict.
"""

from dataclasses import dataclass

from src.utils.validators import blank_to_none


@dataclass(frozen=True)
class DeviceDetails:  # pylint: disable=too-many-instance-attributes
    """One registration's fields; see ``DeviceRegisterRequest`` for each one's meaning.

    ``push_token`` and ``install_id`` are client claims: they find a row, but
    never grant anything on their own (``device_identity``).
    """

    device_name: str
    device_type: str
    wifi_mac: str
    device_os_version: str | None = None
    push_token: str | None = None
    network_name: str | None = None
    install_id: str | None = None
    invite_code: str | None = None
    new_network: bool = False
    terms_version: str | None = None

    @property
    def install_key(self) -> str | None:
        """The install id, with a blank one meaning none (DB-003)."""
        return blank_to_none(self.install_id)

    @property
    def push_key(self) -> str | None:
        """The push token, with a blank one meaning none (DB-003)."""
        return blank_to_none(self.push_token)
