/** The app's only icon entry point; screens never import an icon set. */

import React from 'react';
import Feather from 'react-native-vector-icons/Feather';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';

import {colors, sizes} from '@styles/theme';

export type IconName =
  | 'wifi'
  | 'wifi-off'
  | 'smartphone'
  | 'monitor'
  | 'battery'
  | 'lock'
  | 'user-plus'
  | 'users'
  | 'home'
  | 'bell'
  | 'volume-2'
  | 'vibrate'
  | 'chevron-left'
  | 'chevron-right'
  | 'help-circle'
  | 'check'
  | 'x'
  | 'info'
  | 'trash-2'
  | 'eye'
  | 'eye-off'
  | 'shield'
  | 'moon'
  | 'tv'
  | 'edit-2';

interface IconProps {
  name: IconName;
  size?: number;
  color?: string;
}

export function Icon({name, size, color}: IconProps): React.JSX.Element {
  const resolvedSize = size ?? sizes.iconSm;
  const resolvedColor = color ?? colors.textPrimary;

  if (name === 'vibrate') {
    return (
      <MaterialCommunityIcons
        name="vibrate"
        size={resolvedSize}
        color={resolvedColor}
      />
    );
  }

  return <Feather name={name} size={resolvedSize} color={resolvedColor} />;
}
