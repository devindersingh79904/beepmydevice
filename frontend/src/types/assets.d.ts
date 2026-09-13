/** Lets Metro-bundled assets be imported instead of `require()`d. */

declare module '*.png' {
  import type {ImageSourcePropType} from 'react-native';

  const source: ImageSourcePropType;
  export default source;
}

declare module '*.jpg' {
  import type {ImageSourcePropType} from 'react-native';

  const source: ImageSourcePropType;
  export default source;
}

declare module '*.wav' {
  const source: number;
  export default source;
}
