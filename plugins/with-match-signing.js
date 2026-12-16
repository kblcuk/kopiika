const { withXcodeProject } = require('@expo/config-plugins');
const {
	findNativeTargetByName,
	findFirstNativeTarget,
} = require('@expo/config-plugins/build/ios/Target');
const {
	getBuildConfigurationsForListId,
	getProjectSection,
	isNotComment,
} = require('@expo/config-plugins/build/ios/utils/Xcodeproj');

function setBuildSettings(buildSettings, { profileName, appleTeamId }) {
	buildSettings.CODE_SIGN_STYLE = 'Manual';
	buildSettings.CODE_SIGN_IDENTITY = '"Apple Development"';
	buildSettings.DEVELOPMENT_TEAM = appleTeamId;
	buildSettings.PROVISIONING_PROFILE_SPECIFIER = `"${profileName}"`;
}

// Signs every configuration for development, Release included, so that
// `expo run:ios --device --configuration Release` can install on a phone.
// Store builds archive with this too: fastlane's `gym` re-signs them with the App
// Store profile on export. `ios.appleTeamId` alone isn't enough, since automatic
// signing only finds profiles that Xcode manages, not the ones from match.
function withMatchSigning(config, props) {
	return withXcodeProject(config, (config) => {
		const project = config.modResults;
		const nativeTargetEntry = props.targetName
			? findNativeTargetByName(project, props.targetName)
			: findFirstNativeTarget(project);
		const [nativeTargetId, nativeTarget] = nativeTargetEntry;

		for (const [, buildConfig] of getBuildConfigurationsForListId(
			project,
			nativeTarget.buildConfigurationList
		)) {
			setBuildSettings(buildConfig.buildSettings, {
				profileName: props.profileName,
				appleTeamId: props.appleTeamId,
			});
		}

		for (const [, item] of Object.entries(getProjectSection(project)).filter(isNotComment)) {
			if (!item.attributes.TargetAttributes[nativeTargetId]) {
				item.attributes.TargetAttributes[nativeTargetId] = {};
			}

			item.attributes.TargetAttributes[nativeTargetId].ProvisioningStyle = 'Manual';
			item.attributes.TargetAttributes[nativeTargetId].DevelopmentTeam =
				`"${props.appleTeamId}"`;
		}

		return config;
	});
}

module.exports = withMatchSigning;
