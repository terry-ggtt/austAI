const { withAndroidStyles } = require('expo/config-plugins');

// The Expo template uses a full-window grid bitmap until React draws the first frame.
module.exports = function withAustLaunchTheme(config) {
  return withAndroidStyles(config, mod => {
    const theme = mod.modResults.resources.style.find(style => style.$.name === 'Theme.App.SplashScreen');
    const background = theme?.item.find(item => item.$.name === 'android:windowBackground');
    if (!background) throw new Error('Missing Android launch window background');
    background._ = '@color/splashscreen_background';
    return mod;
  });
};
