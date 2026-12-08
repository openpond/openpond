import type { OpenPondProfileSkill } from "@openpond/contracts";
import type { SkillPackageSourceSelection } from "../app-shell/skill-package-source";

export function BuiltInSkillsSettings({
  skills,
  connected,
  onOpenSkillPackage,
}: {
  skills: OpenPondProfileSkill[];
  connected: boolean;
  onOpenSkillPackage: (skill: SkillPackageSourceSelection) => void;
}) {
  return (
    <div className="account-list native-skills-list">
      <div className="account-list-heading">
        <span>OpenPond skills</span>
        <small>Included and enabled automatically with Desktop</small>
      </div>
      <div className="profile-table-frame">
        <table
          className="profile-data-table built-in-skills-table"
          aria-label="Built-in OpenPond skills"
        >
          <thead>
            <tr>
              <th scope="col">Skill</th>
              <th scope="col">Purpose</th>
              <th scope="col">Status</th>
              <th scope="col">Source</th>
            </tr>
          </thead>
          <tbody>
            {skills.map((skill) => (
              <tr key={skill.name}>
                <td>
                  <strong>{skill.name}</strong>
                </td>
                <td>{skill.description}</td>
                <td>
                  {skill.enabled && skill.validationStatus === "valid"
                    ? "Ready, Built in"
                    : "Needs repair"}
                </td>
                <td>
                  <button
                    className="settings-secondary compact"
                    type="button"
                    disabled={!connected || skill.validationStatus !== "valid"}
                    onClick={() => onOpenSkillPackage({
                      name: skill.name,
                      description: skill.description,
                      scope: "builtin",
                      packagePath: skill.sourcePath,
                      files: ["SKILL.md", ...skill.resourceFiles],
                    })}
                    aria-label={`Open ${skill.name} instructions`}
                  >
                    Open
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
